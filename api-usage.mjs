import {randomBytes} from 'node:crypto';

// Only metrics emitted by the CLI are recorded; absent metrics are not zero.
export function normalizeUsage(value){
  const valid=n=>Number.isSafeInteger(n)&&n>=0;
  if(!value||!valid(value.input_tokens)||!valid(value.output_tokens))return null;
  const {input_tokens,output_tokens,cached_input_tokens,reasoning_output_tokens}=value;
  return {
    input_tokens,output_tokens,
    cached_input_tokens:valid(cached_input_tokens)&&cached_input_tokens<=input_tokens?cached_input_tokens:null,
    reasoning_output_tokens:valid(reasoning_output_tokens)&&reasoning_output_tokens<=output_tokens?reasoning_output_tokens:null
  };
}

export function createApiUsage(db){
  db.exec(`CREATE TABLE IF NOT EXISTS api_requests(
    id TEXT PRIMARY KEY, token_id TEXT NOT NULL, label TEXT NOT NULL, scope TEXT NOT NULL,
    created INTEGER NOT NULL, method TEXT NOT NULL, endpoint TEXT NOT NULL, status INTEGER,
    elapsed_ms INTEGER, description TEXT, job_id TEXT);
    CREATE INDEX IF NOT EXISTS api_requests_date ON api_requests(created);
    CREATE INDEX IF NOT EXISTS api_requests_token_date ON api_requests(token_id,created);
    CREATE TABLE IF NOT EXISTS api_job_usage(
      job_id TEXT PRIMARY KEY, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
      cached_input_tokens INTEGER, reasoning_output_tokens INTEGER);`);
  db.prepare('UPDATE api_requests SET elapsed_ms=max(0,?-created) WHERE elapsed_ms IS NULL').run(Date.now());
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const start=(key,method,url)=>{
    const id=randomBytes(12).toString('hex'),created=Date.now();
    const endpoint=url==='/api/generate'||url==='/v1/jobs'?url:/^\/v1\/jobs\/[a-f0-9]{24}$/.test(url)?'/v1/jobs/:id':'/v1/*';
    run('INSERT INTO api_requests(id,token_id,label,scope,created,method,endpoint) VALUES(?,?,?,?,?,?,?)',
      id,key.id,key.label,key.scope,created,method,endpoint);
    if(endpoint==='/v1/jobs/:id')run('UPDATE api_requests SET description=? WHERE id=?','Auftrag '+url.split('/').at(-1),id);
    return id;
  };
  function finish(id,status){
    run('UPDATE api_requests SET status=?,elapsed_ms=max(0,?-created) WHERE id=?',status,Date.now(),id);
  }
  function describe(id,scope,input){
    const description=scope==='ask'?input.slice(0,2000):
      JSON.stringify({source:input.source,language:input.language,framework:input.framework,
        contextFiles:Object.keys(input.context),requirements:input.requirements.slice(0,1000)});
    run('UPDATE api_requests SET description=? WHERE id=?',description,id);
  }
  function attach(id,jobId){run('UPDATE api_requests SET job_id=? WHERE id=?',jobId,id)}
  function recordUsage(id,value){
    const u=normalizeUsage(value);
    if(u)run(`INSERT INTO api_job_usage VALUES(?,?,?,?,?)
      ON CONFLICT(job_id) DO UPDATE SET input_tokens=excluded.input_tokens,output_tokens=excluded.output_tokens,
      cached_input_tokens=excluded.cached_input_tokens,reasoning_output_tokens=excluded.reasoning_output_tokens`,
      id,u.input_tokens,u.output_tokens,u.cached_input_tokens,u.reasoning_output_tokens);
  }
  function report(params){
    const days=['7','30','90','all'].includes(params.get('days'))?params.get('days'):'30';
    const since=days==='all'?0:Date.now()-Number(days)*86400000;
    const token=params.get('token')||'';
    const page=Math.min(1000000,Math.max(0,Math.floor(Number(params.get('page'))||0)));
    const args=[since,token,token];
    const from=`FROM api_requests r LEFT JOIN jobs j ON r.job_id=j.id
      LEFT JOIN api_job_usage u ON r.job_id=u.job_id WHERE r.created>=? AND (?='' OR r.token_id=?)`;
    const aggregate=`count(*) AS requests, count(r.job_id) AS jobs, count(u.job_id) AS measured,
      count(CASE WHEN r.method='GET' AND r.endpoint='/v1/jobs/:id' THEN 1 END) AS polls,
      count(CASE WHEN r.status>=400 THEN 1 END) AS errors,
      sum(u.input_tokens) AS input_tokens,sum(u.output_tokens) AS output_tokens,
      sum(u.cached_input_tokens) AS cached_input_tokens,sum(u.reasoning_output_tokens) AS reasoning_output_tokens`;
    return {
      days,token,page,pageSize:50,
      totals:one('SELECT '+aggregate+' '+from,...args),
      keys:all(`SELECT id,label,scope,1 AS active FROM tokens UNION ALL
        SELECT token_id,label,scope,0 FROM api_requests WHERE token_id NOT IN (SELECT id FROM tokens) GROUP BY token_id
        ORDER BY label,id`),
      byToken:all('SELECT r.token_id,r.label,r.scope,max(r.created) AS last_seen,'+aggregate+' '+from+' GROUP BY r.token_id ORDER BY requests DESC,r.token_id',...args),
      rows:all(`SELECT r.*,j.status AS job_status,u.input_tokens,u.output_tokens,u.cached_input_tokens,u.reasoning_output_tokens
        `+from+' ORDER BY r.created DESC,r.rowid DESC LIMIT 50 OFFSET ?',...args,page*50)
    };
  }
  return {start,finish,describe,attach,recordUsage,report};
}
