window.addEventListener('message',async event=>{
  if(event.source!==parent||!event.ports.length)return;
  const port=event.ports[0];
  try{
    mermaid.initialize({startOnLoad:false,theme:'dark',securityLevel:'strict',htmlLabels:false,maxEdges:300});
    const {svg}=await mermaid.render('diagram',event.data);
    document.body.innerHTML=svg;
    new ResizeObserver(()=>port.postMessage(document.body.offsetHeight)).observe(document.body);
  }catch{port.postMessage(-1)}
},{once:true});
