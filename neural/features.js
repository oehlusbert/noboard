// Layout matches local-reader-rl/features.py. Slots 0..4 are the left hand,
// 5..8 the right. Only the left thumb is used for space.
export const ABC = '_ abcdefghijklmnopqrstuvwxyz'
export const DIM = 206, N = 9
const keys = []
for (const [y,row] of ['qwertyuiop','asdfghjkl','zxcvbnm'].entries()) {
  for (let j = 0; j < row.length; j++) {
    keys[ABC.indexOf(row[j])] = [j + [0,.25,.75][y], y, (j >= 5 ? 5 : 0) + [4,3,2,1,1,1,1,2,3,4][j]]
  }
}

function median(a) {
  a.sort()
  return (a[(a.length-1)>>1]+a[a.length>>1])*.5
}

function geometry(frames, transforms) {
  const T = frames.length, p = new Float32Array(T*84), vis = new Uint8Array(T*2)
  for (let t = 0; t < T; t++) {
    for (const hand of frames[t].hands) {
      const i = t*2 + Number(hand.side === 'R')
      const m = transforms?.[i%2]
      vis[i] = 1
      for (let j = 0; j < 21; j++) {
        const u = Math.fround(hand.p[j][0]), v = Math.fround(hand.p[j][1])
        p[i*42+j*2] = m ? m[0][0]*u+m[0][1]*v+m[0][2] : u
        p[i*42+j*2+1] = m ? m[1][0]*u+m[1][1]*v+m[1][2] : v
      }
    }
  }
  for (let h = 0; h < 2; h++) {
    // Linear interpolation by frame, extending endpoints (zeros if absent).
    let last = -1
    for (let t = 0; t <= T; t++) {
      if (t < T && !vis[t*2+h]) continue
      if (last < 0 && t === T) break
      const a = (last < 0 ? t : last)*84+h*42, b = t === T ? a : t*84+h*42
      for (let u = last+1; u < t; u++) {
        const f = (u-last)/(t-last)
        for (let j = 0; j < 42; j++) p[u*84+h*42+j] = p[a+j]+f*(p[b+j]-p[a+j])
      }
      last = t
    }
  }
  const palm = new Float32Array(T*4), span = new Float32Array(T*2)
  for (let i = 0; i < T*2; i++) {
    const j = i*42
    for (let k = j; k < j+2; k++) {
      let sum = p[k]
      for (let a = 10; a <= 34; a+=8) sum = Math.fround(sum+p[k+a])
      palm[2*i+k-j] = sum/5
    }
    span[i] = Math.hypot(p[j+10]-p[j+34],p[j+11]-p[j+35])
  }
  const scale = Math.min(52,Math.max(34,median(span.slice())/2.6))
  const home = new Float32Array(T*4)
  for (let d = 0; d < 4; d++) {
    const center = median(Float32Array.from({length:T},(_,i) => palm[i*4+d]))
    const sum = new Float64Array(T+70), period = Math.max(1,2*T-2)
    for (let j = 0; j < sum.length; j++) {
      const i = Math.abs(j-35)%period
      sum[j] = (sum[j-1] || 0)+palm[4*Math.min(i,period-i)+d]
      // NumPy's reflect-padded cumsum[70:] - cumsum[:-70] covers [-34,+35].
      if (j >= 70) home[(j-70)*4+d] = center*.5+(sum[j]-sum[j-70])/140
    }
  }
  return { p, palm, vis, home, span, scale }
}

function spatial(w, f, x, y, prob, offset, out, s) {
  const hand = Number(f >= 5), side = hand*12
  x /= 4
  y /= 4
  function loc(i) {
    const a = side+i
    return w[a]+x*w[a+2]+y*w[a+4]+x*y*w[a+6]+x*x*w[a+8]+y*y*w[a+10]+w[24+2*f+i]
  }
  const u = loc(0), v = loc(1)
  out[s+14] = (u-4.5)/2
  out[s+15] = (v-1)/2
  if (!f) { prob[offset] = 1; return }
  let sum = 0
  for (let c = 2; c < 28; c++) {
    const k = keys[c], d = (u-k[0])**2+(v-k[1])**2
    const a = Math.exp(-3.1*d-(f+hand === k[2] ? 0 : 1.6))+.015*Math.exp(-1.3*d)
    prob[offset+c-1] = a
    sum += a
  }
  for (let c = 1; c < 27; c++) prob[offset+c] /= Math.max(sum,1e-8)
}

export function features(frames, model, desk = true) {
  const T = frames.length
  const {p,palm,vis,home,span,scale} = geometry(frames,model.metadata.transforms)
  const motion = new Float32Array(T*N*15), x = new Float32Array(T*N*DIM)
  const prob = new Float32Array(T*N*27)
  for (let t = 0; t < T; t++) {
    for (let h = 0; h < 2; h++) {
      const base = t*4+h*2, first = h ? 5 : 0, end = h ? 9 : 5
      let sum = 0, max = 0
      for (let f = first; f < end; f++) {
        const i = t*N+f, j = i*15, s = i*DIM+180
        const tip = t*84+h*42+8*(f-first+h+1)
        for (let d = 0; d < 2; d++) {
          const a = tip+d, b = base+d, prev = t ? a-84 : a
          const v = p[a]-p[prev], joint = p[a-4]-p[prev-4], mid = p[a-2]-p[prev-2]
          const hv = palm[b]-palm[t ? b-4 : b]
          motion[j+d] = v/5
          motion[j+3+d] = (v-hv)/4
          motion[j+5+d] = (v-joint)/3
          motion[j+7+d] = hv/3
          motion[j+11+d] = joint/4
          motion[j+13+d] = (v-mid)/2
          x[s+d] = (p[a]-home[b])/scale
          x[s+2+d] = (p[a]-palm[b])/scale
          x[s+4+d] = (p[a]-p[a-4])/scale
          x[s+6+d] = (p[a]-p[a-2])/scale
          x[s+8+d] = (p[a-4]-palm[b])/scale
          x[s+10+d] = (palm[b]-(d ? 480 : 640))/170
        }
        const speed = Math.hypot(motion[j],motion[j+1])
        motion[j+2] = speed
        if (f) { sum += speed; max = Math.max(max,speed) }
        x[s+12] = (span[t*2+h]-110)/15
        x[s+13] = vis[t*2+h]
        spatial(desk ? model.deskmap : model.keymap,f,x[s],x[s+1],prob,i*27,x,s)
        x[s+16+f] = 2
        x[s+25] = Number(desk)
      }
      for (let f = first; f < end; f++) {
        const j = (t*N+f)*15
        motion[j+9] = sum/4
        motion[j+10] = max*5/6
      }
    }
  }
  for (let i = 0; i < T*N; i++) {
    let dst = i*DIM
    for (let u = -6; u <= 5; u++) {
      const t = Math.max(0,Math.min(T-1,Math.floor(i/N)+u))
      let src = (t*N+i%N)*15
      for (let j = 0; j < 15; j++) x[dst++] = motion[src++]
    }
  }
  for (let i = 0; i < x.length; i++) x[i] = Math.max(-5,Math.min(5,x[i]))
  return {x,prob,T}
}
