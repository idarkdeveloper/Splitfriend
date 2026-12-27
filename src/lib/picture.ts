export interface PictureRow {
  left: string
  right: string
  /** Green for money coming to the person sharing, red for money they owe, plain otherwise. */
  tone: 'pos' | 'neg' | 'plain'
}

/** Draws a group's balances as a picture that reads well in a chat. */
export async function balancePicture(title: string, subtitle: string, rows: PictureRow[], logoUrl: string): Promise<HTMLCanvasElement> {
  const W = 1080
  const ROW = 116
  const top = 300
  const H = top + Math.max(rows.length, 1) * ROW + 170
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')!
  const font = (size: number, weight = 400) => (c.font = `${weight} ${size}px system-ui, -apple-system, Roboto, sans-serif`)
  /** Shortens text with an ellipsis so it never runs into its neighbour. */
  const fit = (text: string, width: number) => {
    if (c.measureText(text).width <= width) return text
    let t = [...text]
    while (t.length && c.measureText(t.join('') + '…').width > width) t = t.slice(0, -1)
    return t.join('').trimEnd() + '…'
  }

  c.fillStyle = '#f3f6fc'
  c.fillRect(0, 0, W, H)
  const sky = c.createLinearGradient(0, 0, W, 240)
  sky.addColorStop(0, '#16213d')
  sky.addColorStop(1, '#1c4bd6')
  c.fillStyle = sky
  c.fillRect(0, 0, W, 240)
  c.fillStyle = '#fff'
  c.textBaseline = 'alphabetic'
  font(60, 700)
  c.fillText(fit(title, W - 128), 64, 122)
  font(34)
  c.globalAlpha = 0.85
  c.fillText(fit(subtitle, W - 128), 64, 184)
  c.globalAlpha = 1

  c.fillStyle = '#fff'
  c.beginPath()
  c.roundRect(40, top - 20, W - 80, Math.max(rows.length, 1) * ROW + 24, 36)
  c.fill()
  if (!rows.length) {
    c.fillStyle = '#151e35'
    font(42, 600)
    c.fillText('Everyone is settled up 🎉', 84, top + 66)
  }
  rows.forEach((r, i) => {
    const y = top + i * ROW
    if (i) {
      c.fillStyle = '#dfe5f2'
      c.fillRect(84, y - 8, W - 168, 2)
    }
    font(42, 700)
    const amount = c.measureText(r.right).width
    c.fillStyle = r.tone === 'pos' ? '#0a7a58' : r.tone === 'neg' ? '#c2412c' : '#151e35'
    c.fillText(r.right, W - 84 - amount, y + 66)
    font(40, 500)
    c.fillStyle = '#151e35'
    c.fillText(fit(r.left, W - 168 - amount - 32), 84, y + 66)
  })

  const logo = new Image()
  logo.src = logoUrl
  await logo.decode().catch(() => undefined)
  if (logo.naturalWidth) c.drawImage(logo, 64, H - 112, 64, 64)
  c.fillStyle = '#566384'
  font(32, 500)
  c.fillText('Tracked with Splitfriend', 148, H - 69)
  return canvas
}
