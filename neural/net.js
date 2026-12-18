import { features, N, DIM } from './features.js'

export async function bytes(url) {
  if (globalThis.process?.versions?.node && !/^https?:/.test(String(url))) {
    const { readFile } = await import('node:fs/promises')
    return new Uint8Array(await readFile(String(url).startsWith('file:') ? new URL(url) : url))
  }
  const r = await fetch(url)
  if (!r.ok) throw Error(`Failed to load ${url} (${r.status})`)
  return new Uint8Array(await r.arrayBuffer())
}

// Pack eight adjacent outputs together so each inner loop walks contiguous memory.
function layer(w,b) {
  const packed = new Float32Array(w.length), cols = b.length, rows = w.length/cols
  let k = 0
  for (let j = 0; j < cols; j += 8)
    for (let i = 0; i < rows; i++)
      for (let n = 0; n < 8; n++) packed[k++] = w[i*cols+j+n]
  return { packed, b, rows, cols }
}

export async function loadWeights(url = new URL('./c920.bin', import.meta.url)) {
  const data = await bytes(url)
  const start = 4+new DataView(data.buffer).getUint32(0,true)
  const metadata = JSON.parse(new TextDecoder().decode(data.subarray(4,start)))
  if (metadata.format !== 'noboard-ctc1' || start%4) throw Error('Invalid neural weights')
  const floats = new Float32Array(data.buffer,start)
  let i = 0
  const get = n => floats.subarray(i,i+=n)
  function network(width) {
    return { first:layer(get(DIM*64),get(64)), second:layer(get(width*32),get(32)),
      head:get(32), bias:get(1)[0] }
  }
  const model = { metadata, mean:get(DIM), inv:get(DIM), keymap:get(42), deskmap:get(42),
    networks:[network(64),network(256)] }
  if (i !== floats.length || !floats.every(Number.isFinite)) throw Error('Damaged neural weights')
  return model
}

function dense(x, {packed:w,b,rows,cols}) {
  const y = new Float32Array((x.length/rows + (x.length/rows)%2)*cols)
  // Accumulate two trajectories against the same eight weights at once.
  for (let start = 0; start < x.length; start+=2*rows) {
    const second = start+rows < x.length ? start+rows : start
    let k = 0, dst = start/rows*cols
    for (let j = 0; j < cols; j+=8) {
      let a0=b[j], a1=b[j+1], a2=b[j+2], a3=b[j+3]
      let a4=b[j+4], a5=b[j+5], a6=b[j+6], a7=b[j+7]
      let b0=a0, b1=a1, b2=a2, b3=a3, b4=a4, b5=a5, b6=a6, b7=a7
      for (let i = 0; i < rows; i++) {
        const a = x[start+i], b = x[second+i]
        const w0=w[k++]; a0+=w0*a; b0+=w0*b
        const w1=w[k++]; a1+=w1*a; b1+=w1*b
        const w2=w[k++]; a2+=w2*a; b2+=w2*b
        const w3=w[k++]; a3+=w3*a; b3+=w3*b
        const w4=w[k++]; a4+=w4*a; b4+=w4*b
        const w5=w[k++]; a5+=w5*a; b5+=w5*b
        const w6=w[k++]; a6+=w6*a; b6+=w6*b
        const w7=w[k++]; a7+=w7*a; b7+=w7*b
      }
      y[dst+0]=Math.max(0,a0); y[dst+cols+0]=Math.max(0,b0)
      y[dst+1]=Math.max(0,a1); y[dst+cols+1]=Math.max(0,b1)
      y[dst+2]=Math.max(0,a2); y[dst+cols+2]=Math.max(0,b2)
      y[dst+3]=Math.max(0,a3); y[dst+cols+3]=Math.max(0,b3)
      y[dst+4]=Math.max(0,a4); y[dst+cols+4]=Math.max(0,b4)
      y[dst+5]=Math.max(0,a5); y[dst+cols+5]=Math.max(0,b5)
      y[dst+6]=Math.max(0,a6); y[dst+cols+6]=Math.max(0,b6)
      y[dst+7]=Math.max(0,a7); y[dst+cols+7]=Math.max(0,b7)
      dst += 8
    }
  }
  return y.subarray(0,x.length/rows*cols)
}

function contrast(h) {
  const out = new Float32Array(h.length*4), stride = N*64
  for (let t = 0; t < h.length; t+=stride) {
    for (let j = t; j < t+64; j++) {
      const l = h[j]+h[j+64]+h[j+128]+h[j+192]+h[j+256]
      const r = h[j+320]+h[j+384]+h[j+448]+h[j+512]
      for (let f = 0; f < N; f++) {
        const k = j+f*64, a = h[k], i = (t+f*64)*4+j-t
        out[i] = a
        out[i+64] = f < 5 ? (l-a)/4 : (r-a)/3
        out[i+128] = f < 5 ? r/4 : l/5
        out[i+192] = a-.5*((k >= 2*stride ? h[k-2*stride] : 0)+(k+2*stride < h.length ? h[k+2*stride] : 0))
      }
    }
  }
  return out
}

export function forward(model, frames, desk = true) {
  const { x,prob,T } = features(frames,model,desk)
  for (let i = 0; i < x.length; i++) {
    const j = i%DIM
    x[i] = Math.max(-4,Math.min(4,(x[i]-model.mean[j])*model.inv[j]))
  }
  const p = new Float32Array(T*28), u = new Float64Array(28)
  for (const net of model.networks) {
    const h = dense(x,net.first)
    const y = dense(net.second.rows === 64 ? h : contrast(h),net.second)
    for (let t = 0; t < T; t++) {
      u.fill(1e-10)
      u[0] = 1
      for (let i = t*N; i < t*N+N; i++) {
        let z = net.bias
        for (let j = 0; j < 32; j++) z += y[i*32+j]*net.head[j]
        const odds = Math.exp(Math.min(18,Math.max(-20,z)))
        for (let c = 1; c < 28; c++) u[c] += odds*prob[i*27+c-1]
      }
      let sum = 0
      for (let c = 0; c < 28; c++) sum += u[c]
      for (let c = 0; c < 28; c++) p[t*28+c] += .5*u[c]/sum
    }
  }
  return p
}
