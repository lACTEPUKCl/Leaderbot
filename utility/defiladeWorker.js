import {execFile} from 'node:child_process';
export function translateViaWorker(_url, {body}) {
  return new Promise((resolve,reject)=>{
    const dir='/run/defilade';
    const child=execFile('/usr/bin/ssh',['-T','-o','BatchMode=yes','-o','IdentitiesOnly=yes',
      '-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+dir+'/known_hosts',
      '-i',dir+'/translator','defilade@153.56.135.206','translate'],
      {timeout:115000,maxBuffer:1024*1024},(err,stdout)=>{
        if(err)return reject(Object.assign(new Error('Translation worker unavailable'),{code:'ECONNRESET'}));
        try {
          const response=JSON.parse(stdout);
          if(response.failure) return reject(Object.assign(new Error('Translation failed'),{code:response.failure}));
          resolve(response);
        } catch { reject(new Error('Invalid translation response')); }
      });
    child.stdin.on('error',()=>{});
    child.stdin.end(body);
  });
}
