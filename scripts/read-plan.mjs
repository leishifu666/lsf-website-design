import {readingPlan,readResource} from './lib/resources.mjs';

const args=process.argv.slice(2),opt=(k,f)=>{const i=args.indexOf(k);return i<0?f:args[i+1];};
try{
  if(!opt('--mode'))throw new Error('用法：node scripts/read-plan.mjs --mode A --stage preview [--topic motion,images] [--text]；G评审可加 --design-mode A');
  const plan=readingPlan({mode:opt('--mode'),stage:opt('--stage','start'),topics:opt('--topic','').split(',').filter(Boolean),designMode:opt('--design-mode',null)});
  if(args.includes('--text')){
    for(const file of plan.resources){
      const {text}=await readResource(file);
      console.log('\n## '+file+'\n\n'+text.trimEnd());
    }
  }else console.log(JSON.stringify(plan,null,2));
}catch(error){console.error(error.message);process.exitCode=1;}
