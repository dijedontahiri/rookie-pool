import {fileURLToPath} from 'node:url';
export default {
  root:fileURLToPath(new URL('../../../',import.meta.url)),cacheDir:'.vite-renderer-probe',
  server:{host:'127.0.0.1',port:5194,strictPort:true,hmr:false},
  optimizeDeps:{entries:['packages/renderer/probe/index.html','packages/renderer/tools/prefilter.html']},
  worker:{format:'es'},
  build:{target:'es2022',rollupOptions:{input:fileURLToPath(new URL('./index.html',import.meta.url))}}
};
