import {repositoryName,repositoryBranch} from './github-shared.mjs';

const base='https://api.github.com';
export function createGitHubClient({token,fetchApi=fetch}){
  if(typeof token!=='string'||!token.trim()||/[\r\n]/.test(token))throw Error('GitHub Token fehlt.');
  async function call(route,{optional=false}={}){
    const response=await fetchApi(base+route,{redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});
    if(optional&&[403,404].includes(response.status))return null;
    if(!response.ok)throw Object.assign(Error('GitHub Anfrage fehlgeschlagen (HTTP '+response.status+'). Token und Repository-Berechtigungen pruefen.'),{status:502});
    return response.json();
  }
  function info(r){
    return {fullName:repositoryName(r.full_name),branch:repositoryBranch(r.default_branch),
      private:r.private===true,canPush:typeof r.permissions?.push==='boolean'?r.permissions.push:null,
      archived:r.archived===true};
  }
  const route=repo=>'/repos/'+repositoryName(repo);
  return {
    async repositories(){
      const output=[];
      for(let page=1;page<=10;page++){
        const items=await call('/user/repos?per_page=100&sort=updated&direction=desc&page='+page);
        if(!Array.isArray(items))throw Error('GitHub Repository-Liste ungueltig.');
        for(const item of items){try{output.push(info(item))}catch{}}
        if(items.length<100)break;
      }
      return output;
    },
    async repository(repo){return info(await call(route(repo)))},
    async author(){
      const user=await call('/user');
      if(typeof user.login!=='string'||!(/^[A-Za-z0-9-]{1,100}$/.test(user.login))||!Number.isSafeInteger(user.id))
        throw Error('GitHub Benutzer ungueltig.');
      return {name:user.login,email:user.id+'+'+user.login+'@users.noreply.github.com'};
    },
    async deployment(repo,sha){
      if(typeof sha!=='string'||!(/^[a-f0-9]{40,64}$/.test(sha)))throw Error('GitHub Commit ungueltig.');
      const path=route(repo),ref=encodeURIComponent(sha);
      const [combined,checks,deployments]=await Promise.all([
        call(path+'/commits/'+ref+'/status',{optional:true}),
        call(path+'/commits/'+ref+'/check-runs?per_page=30',{optional:true}),
        call(path+'/deployments?sha='+ref+'&per_page=5',{optional:true})
      ]);
      const rows=[];
      for(const status of combined?.statuses??[])rows.push({name:String(status.context??'Commit-Status'),state:String(status.state??'unknown')});
      for(const check of checks?.check_runs??[])rows.push({name:String(check.name??'Check'),state:String(check.conclusion??check.status??'unknown')});
      if(Array.isArray(deployments)){
        for(const deployment of deployments){
          if(!Number.isSafeInteger(deployment.id))continue;
          const statuses=await call(path+'/deployments/'+deployment.id+'/statuses?per_page=1',{optional:true});
          rows.push({name:'Deployment: '+String(deployment.environment??'unknown'),state:String(statuses?.[0]?.state??'pending')});
        }
      }
      return {sha,reported:rows.slice(0,40)};
    }
  };
}
