'use client'

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import styles from './ChristmasEffects.module.css'

const ChristmasContext = createContext(false)
const christmasDate = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit' })

function isChristmas() {
  if (process.env.NODE_ENV === 'development') {
    const override = new URLSearchParams(window.location.search).get('christmas')
    // Keep the local dashboard testable even after clicking its home logo.
    return override !== '0'
  }
  const date = christmasDate.format(new Date())
  return date >= '12/24' && date <= '12/31'
}

function subscribe(callback: () => void) {
  const timer = window.setInterval(callback, 1000)
  window.addEventListener('visibilitychange', callback)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener('visibilitychange', callback)
  }
}

function Snowfall({ short = false }: { short?: boolean }) {
  return <div className={`${styles.snowfall} ${short ? styles.short : ''} ${process.env.NODE_ENV === 'development' ? styles.testMotion : ''}`} aria-hidden="true">
    {Array.from({ length: 48 }, (_, i) => <i key={i} style={{
      left: `${(i * 37.73) % 100}%`,
      width: 3 + i % 5,
      height: 3 + i % 5,
      animationDelay: `${-(i % 9) * 0.35}s`,
      animationDuration: `${5 + (i % 7) * 0.6}s`,
    }} />)}
  </div>
}

export function ChristmasEffects({ children, preview = false }: { children: ReactNode; preview?: boolean }) {
  const pathname = usePathname()
  const active = useSyncExternalStore(subscribe, isChristmas, () => false) || preview
  const dashboard = preview || pathname === '/app/dashboard'
  const [greeting, setGreeting] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!active) return
    function onClick(event: MouseEvent) {
      if (!(event.target instanceof Element) || !event.target.closest('[data-christmas-logo]')) return
      setGreeting(Date.now())
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setGreeting(0), 2400)
    }
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('click', onClick, true)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [active])

  return <ChristmasContext.Provider value={active && dashboard}>
    {children}
    {active && dashboard && <Snowfall key={pathname} />}
    {active && greeting !== 0 && <>
      <Snowfall key={greeting} short />
      <div role="status" className={styles.greeting}>Merry Christmas! 🎄</div>
    </>}
  </ChristmasContext.Provider>
}

type Particle = { x: number; y: number; vx: number; vy: number; radius: number; life: number }

const snowLine = 24
const snowCanvasHeight = 100
const snowCanvasPadding = 28
const maxSnowHeight = 23
const accumulationDuration = 4500
const refillDelay = 1200
const refillDuration = 10000

function SnowCap() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current!
    const strip = stripRef.current!
    const context = canvas.getContext('2d')
    if (!context) return
    const reduced = process.env.NODE_ENV !== 'development' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const start = performance.now()
    const bank = Array.from({ length: 120 }, (_, i) => ({
      height: 15 + 3.5 * Math.sin(i * 0.24) + 2 * Math.sin(i * 0.61),
      growthStart: start + (reduced ? 0 : 500),
      growthDuration: reduced ? 0 : accumulationDuration,
      pushed: 0,
    }))
    let particles: Particle[] = []
    let width = 0
    let frame = 0
    let lastTime = performance.now()
    let previous: number | null = null
    function amount(index: number, now: number) {
      const section = bank[index]
      if (now < section.growthStart) return 0
      return section.growthDuration === 0 ? 1 : Math.min(1, (now - section.growthStart) / section.growthDuration)
    }
    function draw(now: number) {
      if (!context) return
      frame = 0
      const delta = Math.min((now - lastTime) / 16.67, 3)
      lastTime = now
      const amounts = bank.map((_, index) => amount(index, now))
      context.clearRect(-snowCanvasPadding, 0, width + snowCanvasPadding * 2, snowCanvasHeight)
      const step = width / bank.length
      const shade = context.createLinearGradient(0, 0, 0, snowLine + 9)
      shade.addColorStop(0, '#ffffff')
      shade.addColorStop(0.65, '#f8fbff')
      shade.addColorStop(1, '#dcecf6')
      context.fillStyle = shade
      context.strokeStyle = '#b8d5e6'
      context.lineWidth = 0.85
      // Draw each contiguous uncleared section as one soft, scalloped bank.
      let i = 0
      while (i < bank.length) {
        if (amounts[i] <= 0.02) { i++; continue }
        const first = i
        while (i < bank.length && amounts[i] > 0.02) i++
        const end = i
        const left = first * step
        const right = end * step
        context.beginPath()
        context.moveTo(left, snowLine)
        for (let j = first; j < end; j++) {
          const x = (j + 0.5) * step
          const y = snowLine - Math.min(maxSnowHeight, bank[j].height * amounts[j] + bank[j].pushed)
          context.lineTo(x, y)
        }
        context.lineTo(right, snowLine)
        for (let j = end - 1; j >= first; j--) {
          context.lineTo((j + 0.5) * step, snowLine + (5 + 2.5 * Math.sin(j * 0.28)) * amounts[j])
        }
        context.closePath()
        context.fill()
        context.stroke()
      }
      particles = particles.filter(particle => particle.life > 0)
      context.fillStyle = '#f8fbff'
      for (const particle of particles) {
        particle.x += particle.vx * delta
        particle.y += particle.vy * delta
        particle.vx *= Math.pow(0.975, delta)
        particle.vy += 0.20 * delta
        particle.life -= 0.033 * delta
        context.globalAlpha = Math.min(1, Math.max(0, particle.life * 2))
        context.beginPath()
        context.ellipse(particle.x, particle.y, particle.radius * 1.3, particle.radius, 0, 0, Math.PI * 2)
        context.fill()
        context.stroke()
      }
      context.globalAlpha = 1
      if (amounts.some(value => value < 1) || particles.length) frame = requestAnimationFrame(draw)
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    function resize() {
      if (!context) return
      width = strip.clientWidth
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round((width + snowCanvasPadding * 2) * ratio)
      canvas.height = Math.round(snowCanvasHeight * ratio)
      context.setTransform(ratio, 0, 0, ratio, snowCanvasPadding * ratio, 0)
      schedule()
    }
    function sweep(event: PointerEvent) {
      if (event.pointerType !== 'mouse' && event.buttons === 0) return
      const x = event.clientX - strip.getBoundingClientRect().left
      const from = Math.min(previous ?? x, x) - 16
      const to = Math.max(previous ?? x, x) + 16
      const direction = x >= (previous ?? x) ? 1 : -1
      const distance = Math.abs(x - (previous ?? x))
      previous = x
      const step = width / bank.length
      const now = performance.now()
      let displaced = 0
      for (let i = 0; i < bank.length; i++) {
        const center = (i + 0.5) * step
        if (center < from || center > to) continue
        const snowAmount = amount(i, now)
        if (snowAmount <= 0.02) continue
        displaced += Math.min(maxSnowHeight, bank[i].height * snowAmount + bank[i].pushed)
        bank[i].growthStart = now + refillDelay
        bank[i].growthDuration = reduced ? 0 : refillDuration
        bank[i].pushed = 0
        if (!reduced && particles.length < 110) particles.push({
          x: center, y: snowLine - 8 - Math.random() * 8,
          vx: direction * (3.5 + Math.min(distance / 5, 5) + Math.random() * 3),
          vy: -0.7 - Math.random() * 2,
          radius: 2.5 + Math.random() * 3.5, life: 1,
        })
      }
      // The leading edge gathers the swept snow into a small ridge before it scatters.
      for (let i = 0; i < bank.length && displaced > 0; i++) {
        const center = (i + 0.5) * step
        const ahead = direction > 0 ? center - to : from - center
        if (amount(i, now) <= 0.02 || ahead < 0 || ahead > 28) continue
        bank[i].pushed = Math.min(8, bank[i].pushed + (1 - ahead / 28) * Math.min(8, displaced / 45))
      }
      schedule()
    }
    function reset() { previous = null }
    const observer = new ResizeObserver(resize)
    observer.observe(strip)
    resize()
    strip.addEventListener('pointerdown', sweep)
    strip.addEventListener('pointermove', sweep)
    strip.addEventListener('pointerleave', reset)
    strip.addEventListener('pointerup', reset)
    strip.addEventListener('pointercancel', reset)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      strip.removeEventListener('pointerdown', sweep)
      strip.removeEventListener('pointermove', sweep)
      strip.removeEventListener('pointerleave', reset)
      strip.removeEventListener('pointerup', reset)
      strip.removeEventListener('pointercancel', reset)
    }
  }, [])

  return <div ref={stripRef} className={styles.strip} aria-hidden="true" data-christmas-snow>
    <canvas ref={canvasRef} className={styles.cap} />
  </div>
}

function Snowman() {
  return <div className={styles.snowman} aria-hidden="true" data-christmas-snowman>
    <span className={styles.snowmanBody}><i /><i /></span>
    <span className={styles.snowmanArmLeft} />
    <span className={styles.snowmanArmRight} />
    <span className={styles.snowmanHead}><i /><i /><b /><em /></span>
    <span className={styles.snowmanScarf} />
    <span className={styles.snowmanHat} />
  </div>
}

export function ChristmasCard({ children, snowman = false }: { children: ReactNode; snowman?: boolean }) {
  const active = useContext(ChristmasContext)
  return <div className="relative grid min-w-0">
    {children}
    {active && <SnowCap />}
    {active && snowman && <Snowman />}
  </div>
}
