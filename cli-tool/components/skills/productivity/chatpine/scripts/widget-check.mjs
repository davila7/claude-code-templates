import {readFileSync} from 'node:fs'
const args = process.argv.slice(2)
const valid = /^(?:[a-f0-9]{24}|[a-f0-9]{32})$/
if (args[0] === '--site') {
  if (args.length !== 2 || !valid.test(args[1])) throw Error('Expected one public 24- or 32-character lowercase hex site ID')
  console.log('<script async src="https://chatpine.com/widget.js" data-site="'+args[1]+'" data-lang="en"></script>')
} else {
  if (!args.length) throw Error('Supply paths to HTML or JSX files from one rendered page')
  const ids = []
  for (const path of args) {
    const source = readFileSync(path, 'utf8')
    for (const tag of source.match(/<script\b[^>]*>/gi) || []) {
      if (/\ssrc\s*=\s*["']https:\/\/chatpine\.com\/widget\.js["']/i.test(tag)) {
        ids.push(tag.match(/\sdata-site\s*=\s*["']([^"']+)["']/i)?.[1] || '')
      }
    }
  }
  console.log(JSON.stringify({literalWidgets:ids.length, invalidIds:ids.filter(x=>!valid.test(x)).length}))
  if (ids.length !== 1 || !valid.test(ids[0])) process.exitCode = 1
}
