import { build } from '/mnt/game/node_modules/vite/dist/node/index.js'
import { gzipSync } from 'node:zlib'
const result = await build({
  root: '/mnt/game/apps/game',
  configFile: false,
  envFile: false,
  publicDir: false,
  mode: 'shelter-testers',
  logLevel: 'silent',
  build: {
    write: false,
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
    rolldownOptions: { output: { codeSplitting: false } },
  },
})
const files = (Array.isArray(result) ? result[0] : result).output
const js = files.filter((f) => f.type === 'chunk')
if (js.length !== 1) throw Error('Expected single module')
const css = files.find((f) => f.fileName.endsWith('.css')).source
const storage =
  '<script>for(const name of ["localStorage","sessionStorage"]){const data=new Map();Object.defineProperty(window,name,{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),clear:()=>data.clear()}})}</script>'
const html = files
  .find((f) => f.fileName === 'index.html')
  .source.replace(
    /<link rel="stylesheet"[^>]+>/,
    () => '<style>' + css.replace(/<\/style/gi, '<\\/style') + '</style>',
  )
  .replace(
    /<script type="module"[^>]*src=[^>]+><\/script>/,
    () =>
      storage +
      '<script type="module">' +
      js[0].code.replace(/<\/script/gi, '<\\/script') +
      '</script>',
  )
if (!html.includes(storage)) throw Error('Module missing')
process.stdout.write(gzipSync(html, { level: 1 }))
