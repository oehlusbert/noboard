import { keys, nearest, space } from '../decoder/layout.js'

const ink = '#121a30', light = '#fbfcff', signal = '#ffdf58'
const font = size => `600 ${size}px "Helvetica Neue", Arial, sans-serif`
const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y)
const clamp = (n,lo,hi) => Math.min(hi,Math.max(lo,n))

function panel(c,x,y,w,h,r,color) {
  c.fillStyle = color
  c.beginPath()
  c.roundRect(x,y,w,h,r)
  c.fill()
}

// Project all four corners. Letterforms stay upright even on a skewed plane.
function keyboard(c,{quad,tips=[],taps=[],t,width},reduced) {
  const scale = width/1280
  const hits = new Map()
  let latest
  for (let i=taps.length-1;i>=0;i--) {
    const age = t-taps[i].t
    if (age > 460) break
    if (age < 0) continue
    const key = nearest(taps[i])
    latest ??= key
    if (!hits.has(key)) hits.set(key,age)
  }
  c.textAlign='center'
  c.textBaseline='middle'
  for (const k of keys) {
    const dx = (k.width || 1)/2 - .048, dy = .44
    const corners = [[-dx,-dy],[dx,-dy],[dx,dy],[-dx,dy]].map(([x,y])=>quad(k.x+x,k.y+y))
    const [a,b,,d] = corners, center = quad(k.x,k.y)
    const size = Math.min(dist(a,b),dist(a,d))
    if (!Number.isFinite(size) || size < 2) continue
    const age = hits.get(k) ?? Infinity
    const lit = latest===k && age < 260
    const fade = reduced ? 0 : clamp((460-age)/260,0,1)
    c.beginPath()
    for (let i=0;i<4;i++) {
      const p=corners[i], q=corners[(i+1)%4]
      if (!i) c.moveTo((p.x+q.x)/2,(p.y+q.y)/2)
      c.arcTo(q.x,q.y,corners[(i+2)%4].x,corners[(i+2)%4].y,size*.18)
    }
    c.closePath()
    c.fillStyle = 'rgba(11,20,43,.62)'
    c.fill()
    if (lit || fade) {
      c.globalAlpha = lit ? 1 : fade*.42
      c.fillStyle=signal
      c.fill()
      c.globalAlpha=1
    }
    c.lineWidth=(lit?2.8:1.55)*scale
    c.strokeStyle=lit ? ink : 'rgba(255,255,255,.82)'
    c.stroke()
    const sizePx = clamp(size*.54,18*scale,30*scale)
    c.font=font(sizePx)
    c.fillStyle=lit ? ink : light
    if (k === space) {
      const x=center.x, y=center.y
      c.beginPath()
      c.moveTo(x-sizePx,y-sizePx*.17)
      c.lineTo(x-sizePx,y+sizePx*.12)
      c.lineTo(x+sizePx,y+sizePx*.12)
      c.lineTo(x+sizePx,y-sizePx*.17)
      c.lineWidth=scale*3
      c.strokeStyle=c.fillStyle
      c.stroke()
    } else {
      c.fillText(k.char.toUpperCase(),center.x,center.y+sizePx*.04)
      if (k.char==='f' || k.char==='j')
        panel(c,center.x-sizePx*.21,center.y+size*.35,sizePx*.42,2*scale,scale,c.fillStyle)
    }
  }
  for (const tip of tips) {
    c.beginPath()
    c.arc(tip.x,tip.y,5*scale,0,Math.PI*2)
    c.lineWidth=2.5*scale
    c.strokeStyle=ink
    c.stroke()
    c.fillStyle=light
    c.fill()
  }
}

function wrap(c,text,max) {
  const lines=[]
  for (const paragraph of text.split('\n')) {
    let line=''
    for (let word of paragraph.split(/\s+/)) {
      if (!word) continue
      if (line && c.measureText(line+' '+word).width>max) {
        lines.push(line)
        line=''
      }
      while (c.measureText(word).width>max) {
        let n=1
        while (n<word.length && c.measureText(word.slice(0,n+1)).width<=max) n++
        lines.push(word.slice(0,n))
        word=word.slice(n)
      }
      line+= (line?' ':'')+word
    }
    lines.push(line)
  }
  return lines
}

function captions(c,state,reduced) {
  const {text='',words=[],tracking,taps=[],t,view,width,height,quad}=state
  const scale=Math.min(width/1280,height/620)
  const x=width*.073, top=height*.072
  const size=48*scale, pad=18*scale, step=size*1.35
  const measure=s=>c.measureText(s).width
  c.textAlign='left'
  c.textBaseline='alphabetic'
  c.font=font(size)
  const lines=wrap(c,text,width-2*x-2*pad-20*scale)
  const keysOn = view==='keys' && tracking && quad
  const ceiling = keysOn ? Math.min(quad(-.5,-.5).y,quad(11.25,-.5).y,quad(-.5,3.5).y,quad(11.25,3.5).y) : height*.52
  const available = Math.max(1,Math.min(3,Math.floor((ceiling-top-10*scale)/step)))
  const visible=lines.slice(-available)
  let y=top
  for (const [i,line] of visible.entries()) {
    if (!tracking && !line) continue
    const last=i===visible.length-1
    const length=measure(line)
    panel(c,x,y,length+pad*2+(last?15*scale:0),step-2*scale,9*scale,'rgba(12,21,43,.91)')
    c.fillStyle=light
    c.fillText(line,x+pad,y+size*.99)
    const elapsed=t-(taps.at(-1)?.t ?? 0)
    if (last && tracking && (reduced || !text || elapsed<650 || elapsed%1100<750))
      panel(c,x+pad+length+5*scale,y+size*.22,7*scale,size*.89,1*scale,signal)
    y+=step
  }

  c.font=font(26*scale)
  function chip(message, color, background) {
    const w=measure(message)+pad*2
    panel(c,x,y+9*scale,w,47*scale,8*scale,background)
    c.fillStyle=color
    c.fillText(message,x+pad,y+42*scale)
  }
  if (!tracking) {
    chip(text ? 'Tracking paused' : 'Rest both hands on the desk',ink,signal)
    return
  }
  if (!keysOn || y+62*scale>ceiling) return
  // Use tap time, not wall time, so seeking to any video frame reproduces it.
  for (let i=words.length-1;i>=0;i--) {
    const w=words[i]
    if (!w.corrected || !w.raw || !w.text) continue
    const age=t-taps[w.tapTo-1]?.t
    if (!(age>=0 && age<1450)) continue
    const shorten=s=>s.length>17?s.slice(0,16)+'…':s
    const raw=shorten(w.raw), fixed=shorten(w.text)
    c.globalAlpha=reduced ? 1 : clamp((1450-age)/240,0,1)
    chip(raw+'  →  '+fixed,ink,signal)
    c.fillStyle=ink
    c.fillRect(x+pad-2*scale,y+33*scale,measure(raw)+4*scale,2.4*scale)
    c.globalAlpha=1
    break
  }
}

export function createRenderer(canvas) {
  const c=canvas.getContext('2d')
  const motion=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
  return {
    draw(state) {
      const {width,height,source,view,tracking,quad}=state
      if (!(width>0 && height>0)) return
      if (canvas.width!==width) canvas.width=width
      if (canvas.height!==height) canvas.height=height
      c.save()
      c.fillStyle=ink
      c.fillRect(0,0,width,height)
      if (source) c.drawImage(source,0,0,width,height)
      if (view==='keys' && tracking && quad) keyboard(c,state,motion?.matches)
      captions(c,state,motion?.matches)
      c.restore()
    }
  }
}
