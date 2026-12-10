import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import gsap from 'gsap'
import { useGSAP } from '@gsap/react'
import { Switch } from 'radix-ui'
import {
  Activity,
  Brain,
  Compass,
  Crosshair,
  ExternalLink,
  Maximize2,
  Minimize2,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { Session } from './director.ts'
import type { DesktopState, LiveMeeting, LiveStatus, TelemetryBundle } from './liveTypes.ts'
import {
  CORTICAL_LOBES,
  buildNeuralGraph,
  getLobeMeta,
  resolveSemanticZoomTier,
  shouldShowNodeLabel,
  stepNeuralPhysics,
  syncPhysicsBodies,
} from './neuralGraph.ts'
import type { CorticalLobeId, NeuralNode, NeuralSynapse, PhysicsBody, SemanticZoomTier } from './neuralGraph.ts'

type ProjectedLabel = {
  id: string
  label: string
  descriptor: string
  color: string
  kind: NeuralNode['kind']
  x: number
  y: number
  scale: number
  selected: boolean
  hovered: boolean
  showDescriptor: boolean
}

type ActionPotential = {
  synapseIndex: number
  t: number
  speed: number
  color: string
  cascadeRemaining: number
}

const CURVE_SEGMENTS = 10
const MAX_PULSES = 56

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean
  const num = Number.parseInt(full, 16)
  if (Number.isNaN(num)) return [0.6, 0.7, 0.9]
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255]
}

function makeGlowTexture(innerStop = 0.18): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(innerStop, 'rgba(255,255,255,0.78)')
    grad.addColorStop(0.48, 'rgba(255,255,255,0.22)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 128, 128)
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.needsUpdate = true
  return tex
}

function bezierMidpoint(
  sx: number, sy: number, sz: number,
  tx: number, ty: number, tz: number,
): [number, number, number] {
  const mx = (sx + tx) * 0.5
  const my = (sy + ty) * 0.5
  const mz = (sz + tz) * 0.5
  const dx = tx - sx
  const dy = ty - sy
  const dz = tz - sz
  const chord = Math.hypot(dx, dy, dz)
  const radLen = Math.hypot(mx, my, mz) || 1
  // Bow axonal tracts gently outward like white-matter cortical bundles
  const bow = Math.min(34, chord * 0.16)
  return [
    mx + (mx / radLen) * bow,
    my + (my / radLen) * bow + bow * 0.18,
    mz + (mz / radLen) * bow,
  ]
}

function evalQuadBezier(
  sx: number, sy: number, sz: number,
  cx: number, cy: number, cz: number,
  tx: number, ty: number, tz: number,
  t: number,
): [number, number, number] {
  const inv = 1 - t
  const a = inv * inv
  const b = 2 * inv * t
  const c = t * t
  return [
    a * sx + b * cx + c * tx,
    a * sy + b * cy + c * ty,
    a * sz + b * cz + c * tz,
  ]
}

export type NeuralMindStarfieldProps = {
  session: Session
  status?: LiveStatus | null
  meeting?: LiveMeeting | null
  desktop?: DesktopState | null
  telemetry?: TelemetryBundle | null
  standaloneCompanion?: boolean
  companionHref?: string
}

export function NeuralMindStarfield({
  session,
  status,
  meeting,
  desktop,
  telemetry,
  standaloneCompanion = false,
  companionHref,
}: NeuralMindStarfieldProps) {
  const rootRef = useRef<HTMLElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const fallbackCanvasRef = useRef<HTMLCanvasElement>(null)

  const prefersReducedMotion = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  )

  const [selectedLobe, setSelectedLobe] = useState<CorticalLobeId | 'all'>('all')
  const [selectedNodeId, setSelectedNodeId] = useState<string>('aria-core')
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [autoOrbit, setAutoOrbit] = useState(() => !prefersReducedMotion)
  const [liveFiring, setLiveFiring] = useState(true)
  const [guestShieldPreview, setGuestShieldPreview] = useState(false)
  const [expandedFullscreen, setExpandedFullscreen] = useState(standaloneCompanion)
  const [zoomTier, setZoomTier] = useState<SemanticZoomTier>('meso')
  const [cameraDistReadout, setCameraDistReadout] = useState(395)
  const [projectedLabels, setProjectedLabels] = useState<ProjectedLabel[]>([])
  const [rendererMode] = useState<'webgl' | 'canvas3d'>(() => {
    if (typeof document === 'undefined') return 'canvas3d'
    try {
      const probe = document.createElement('canvas')
      return probe.getContext('webgl2') || probe.getContext('webgl') ? 'webgl' : 'canvas3d'
    } catch {
      return 'canvas3d'
    }
  })
  const [firingCount, setFiringCount] = useState(0)

  const graph = useMemo(
    () => buildNeuralGraph({
      session,
      status,
      meeting,
      desktop,
      telemetry,
      guestShieldOverride: guestShieldPreview,
    }),
    [session, status, meeting, desktop, telemetry, guestShieldPreview],
  )

  const graphRef = useRef(graph)
  const bodiesRef = useRef<Map<string, PhysicsBody>>(new Map())
  const pulsesRef = useRef<ActionPotential[]>([])
  const seenSpanIdsRef = useRef<Set<string>>(new Set())
  const selectedIdRef = useRef(selectedNodeId)
  const hoveredIdRef = useRef(hoveredNodeId)
  const lobeFilterRef = useRef(selectedLobe)
  const autoOrbitRef = useRef(autoOrbit)
  const liveFiringRef = useRef(liveFiring)

  useEffect(() => {
    graphRef.current = graph
    selectedIdRef.current = selectedNodeId
    hoveredIdRef.current = hoveredNodeId
    lobeFilterRef.current = selectedLobe
    autoOrbitRef.current = autoOrbit
    liveFiringRef.current = liveFiring
  }, [graph, selectedNodeId, hoveredNodeId, selectedLobe, autoOrbit, liveFiring])

  const cameraCtrlRef = useRef<{
    flyTo: (target: { x: number; y: number; z: number }, distance: number) => void
    dollyBy: (factor: number) => void
    reset: () => void
  } | null>(null)

  const spawnSynapticPulse = useCallback((synIdx: number, cascadeRemaining = 1) => {
    const g = graphRef.current
    const syn = g.synapses[synIdx]
    if (!syn) return
    if (pulsesRef.current.length >= MAX_PULSES) pulsesRef.current.shift()
    const targetNode = g.nodes.find(n => n.id === syn.target)
    pulsesRef.current.push({
      synapseIndex: synIdx,
      t: 0,
      speed: 0.0075 + syn.strength * 0.0085,
      color: targetNode?.color ?? '#38bdf8',
      cascadeRemaining,
    })
    const srcBody = bodiesRef.current.get(syn.source)
    if (srcBody) srcBody.energy = Math.min(1, srcBody.energy + 0.55)
  }, [])

  const fireFromNode = useCallback((nodeId: string, cascade = 2) => {
    const g = graphRef.current
    const body = bodiesRef.current.get(nodeId)
    if (body) body.energy = 1
    g.synapses.forEach((syn, idx) => {
      if (syn.source === nodeId || syn.target === nodeId) {
        spawnSynapticPulse(idx, cascade)
      }
    })
  }, [spawnSynapticPulse])

  const fireThoughtCascade = useCallback(() => {
    fireFromNode('aria-core', 2)
    const g = graphRef.current
    const activeSkills = g.nodes.filter(n => n.kind === 'skill' && n.status.startsWith('Active'))
    for (const sk of activeSkills.slice(0, 3)) {
      fireFromNode(sk.id, 1)
    }
    fireFromNode('subagent-foundry-maf', 2)
  }, [fireFromNode])

  // Sync physics bodies & fire real-time bursts whenever new memories or OTel spans arrive!
  useEffect(() => {
    const { bodies, newlyBornIds } = syncPhysicsBodies(bodiesRef.current, graph)
    bodiesRef.current = bodies
    for (const bornId of newlyBornIds.slice(0, 8)) {
      fireFromNode(bornId, 1)
    }
    for (const sp of telemetry?.spans.slice(-12) ?? []) {
      if (!seenSpanIdsRef.current.has(sp.spanId)) {
        seenSpanIdsRef.current.add(sp.spanId)
        const match = graph.nodes.find(n => n.telemetry?.spanId === sp.spanId)
        if (match) fireFromNode(match.id, 2)
      }
    }
  }, [graph, telemetry, fireFromNode])

  useGSAP(() => {
    if (prefersReducedMotion) return
    gsap.fromTo(
      '.neural-hud-enter',
      { autoAlpha: 0, y: 10 },
      { autoAlpha: 1, y: 0, duration: 0.42, stagger: 0.04, ease: 'power3.out' },
    )
  }, { scope: rootRef })

  // Main 3D WebGL (Three.js) + Software-3D Fallback Engine
  useEffect(() => {
    const container = viewportRef.current
    if (!container) return

    let disposed = false
    let rafId = 0

    // Attempt WebGL initialization when supported
    let glRenderer: THREE.WebGLRenderer | null = null
    if (rendererMode === 'webgl') {
      try {
        glRenderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          powerPreference: 'high-performance',
        })
      } catch {
        glRenderer = null
      }
    }

    if (!glRenderer) {
      // Software 3D-projected Canvas2D fallback for GPU-less CI / RDP environments
      let rotY = 0.4
      let rotX = 0.22
      let camDist = 330
      let panX = 0
      let panY = 0
      let dragging = false
      let lastX = 0
      let lastY = 0

      cameraCtrlRef.current = {
        flyTo: (target, distance) => {
          panX = -target.x * 0.6
          panY = target.y * 0.6
          camDist = Math.max(70, Math.min(620, distance))
        },
        dollyBy: (factor) => {
          camDist = Math.max(70, Math.min(620, camDist * factor))
        },
        reset: () => {
          rotY = 0.4
          rotX = 0.22
          camDist = 330
          panX = 0
          panY = 0
        },
      }

      const canvas = fallbackCanvasRef.current
      if (!canvas) return
      const onDown = (e: PointerEvent) => { dragging = true; lastX = e.clientX; lastY = e.clientY }
      const onMove = (e: PointerEvent) => {
        if (!dragging) return
        rotY += (e.clientX - lastX) * 0.007
        rotX = Math.max(-1.2, Math.min(1.2, rotX + (e.clientY - lastY) * 0.007))
        lastX = e.clientX
        lastY = e.clientY
      }
      const onUp = () => { dragging = false }
      const onWheel = (e: WheelEvent) => {
        e.preventDefault()
        camDist = Math.max(70, Math.min(620, camDist * (e.deltaY > 0 ? 1.1 : 0.9)))
      }
      canvas.addEventListener('pointerdown', onDown)
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      canvas.addEventListener('wheel', onWheel, { passive: false })

      let frameCounter = 0
      const project3D = (x: number, y: number, z: number, w: number, h: number) => {
        const cosY = Math.cos(rotY)
        const sinY = Math.sin(rotY)
        const cosX = Math.cos(rotX)
        const sinX = Math.sin(rotX)
        const x1 = x * cosY - z * sinY
        const z1 = x * sinY + z * cosY
        const y2 = y * cosX - z1 * sinX
        const z2 = y * sinX + z1 * cosX + camDist
        if (z2 <= 15) return null
        const fov = 420
        const scale = fov / z2
        return { sx: w / 2 + (x1 + panX) * scale, sy: h / 2 - (y2 + panY) * scale, z2, scale }
      }

      const tickFallback = (nowMs: number) => {
        if (disposed) return
        const rect = container.getBoundingClientRect()
        const w = Math.max(320, rect.width)
        const h = Math.max(280, rect.height)
        if (canvas.width !== Math.floor(w) || canvas.height !== Math.floor(h)) {
          canvas.width = Math.floor(w)
          canvas.height = Math.floor(h)
        }
        const ctx = canvas.getContext('2d')
        if (ctx) {
          const tSec = nowMs / 1000
          if (autoOrbitRef.current && !dragging && !prefersReducedMotion) rotY += 0.0022
          stepNeuralPhysics(bodiesRef.current, graphRef.current.synapses, tSec, prefersReducedMotion)

          ctx.fillStyle = '#040711'
          ctx.fillRect(0, 0, w, h)

          const g = graphRef.current
          for (const syn of g.synapses) {
            const sb = bodiesRef.current.get(syn.source)
            const tb = bodiesRef.current.get(syn.target)
            if (!sb || !tb) continue
            const p1 = project3D(sb.x, sb.y, sb.z, w, h)
            const p2 = project3D(tb.x, tb.y, tb.z, w, h)
            if (!p1 || !p2) continue
            ctx.strokeStyle = syn.active ? 'rgba(99,102,241,0.28)' : 'rgba(148,163,184,0.1)'
            ctx.lineWidth = syn.active ? 1.2 : 0.6
            ctx.beginPath()
            ctx.moveTo(p1.sx, p1.sy)
            ctx.lineTo(p2.sx, p2.sy)
            ctx.stroke()
          }

          const labelsNext: ProjectedLabel[] = []
          const tier = resolveSemanticZoomTier(camDist)
          const sel = selectedIdRef.current
          const connectedSet = new Set<string>()
          for (const syn of g.synapses) {
            if (syn.source === sel) connectedSet.add(syn.target)
            if (syn.target === sel) connectedSet.add(syn.source)
          }

          for (const n of g.nodes) {
            const b = bodiesRef.current.get(n.id)
            if (!b) continue
            const p = project3D(b.x, b.y, b.z, w, h)
            if (!p) continue
            const r = Math.max(2.5, (n.importance * 0.8 + 2) * p.scale * 0.85)
            ctx.fillStyle = n.color
            ctx.beginPath()
            ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2)
            ctx.fill()
            const isSel = n.id === sel
            if (shouldShowNodeLabel({
              node: n,
              tier,
              distanceToCamera: p.z2,
              isSelected: isSel,
              isHovered: n.id === hoveredIdRef.current,
              isConnectedToSelected: connectedSet.has(n.id),
            })) {
              labelsNext.push({
                id: n.id,
                label: n.label,
                descriptor: n.subtitle,
                color: n.color,
                kind: n.kind,
                x: p.sx,
                y: p.sy - r - 6,
                scale: Math.max(0.78, Math.min(1.12, p.scale)),
                selected: isSel,
                hovered: n.id === hoveredIdRef.current,
                showDescriptor: tier === 'micro' || isSel,
              })
            }
          }

          frameCounter += 1
          if (frameCounter % 4 === 0) {
            setZoomTier(tier)
            setCameraDistReadout(Math.round(camDist))
            setProjectedLabels(labelsNext.slice(0, 32))
          }
        }
        rafId = requestAnimationFrame(tickFallback)
      }
      rafId = requestAnimationFrame(tickFallback)

      return () => {
        disposed = true
        cancelAnimationFrame(rafId)
        canvas.removeEventListener('pointerdown', onDown)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        canvas.removeEventListener('wheel', onWheel)
      }
    }

    // Hardware-accelerated Three.js 3D Connectome Engine
    const renderer = glRenderer
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.display = 'block'
    renderer.domElement.setAttribute('aria-hidden', 'true')
    container.insertBefore(renderer.domElement, container.firstChild)

    const scene = new THREE.Scene()
    scene.fog = new THREE.FogExp2(0x040711, 0.00085)

    // 3-point cortical lighting so 3D neural somas render with genuine spherical depth & specular sheen
    const ambientLight = new THREE.AmbientLight(0x94a3b8, 0.85)
    const keyLight = new THREE.PointLight(0xe0e7ff, 2.4, 900, 0.4)
    keyLight.position.set(190, 210, 240)
    const rimLight = new THREE.PointLight(0x38bdf8, 1.8, 900, 0.4)
    rimLight.position.set(-210, -150, -190)
    scene.add(ambientLight, keyLight, rimLight)

    const camera = new THREE.PerspectiveCamera(46, 16 / 9, 4, 2400)
    camera.position.set(115, 78, 370)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.075
    controls.minDistance = 48
    controls.maxDistance = 680
    controls.rotateSpeed = 0.65
    controls.zoomSpeed = 0.95
    controls.panSpeed = 0.7
    controls.autoRotate = autoOrbitRef.current && !prefersReducedMotion
    controls.autoRotateSpeed = 0.48

    cameraCtrlRef.current = {
      flyTo: (target, distance) => {
        const dir = new THREE.Vector3()
          .subVectors(camera.position, controls.target)
          .normalize()
        if (dir.lengthSq() < 0.01) dir.set(0.3, 0.25, 0.92).normalize()
        const destPos = new THREE.Vector3(target.x, target.y, target.z).addScaledVector(dir, distance)
        if (prefersReducedMotion) {
          controls.target.set(target.x, target.y, target.z)
          camera.position.copy(destPos)
          controls.update()
          return
        }
        gsap.to(controls.target, {
          x: target.x,
          y: target.y,
          z: target.z,
          duration: 0.6,
          ease: 'power3.out',
        })
        gsap.to(camera.position, {
          x: destPos.x,
          y: destPos.y,
          z: destPos.z,
          duration: 0.6,
          ease: 'power3.out',
        })
      },
      dollyBy: (factor) => {
        const offset = new THREE.Vector3().subVectors(camera.position, controls.target)
        const nextLen = Math.max(55, Math.min(650, offset.length() * factor))
        offset.setLength(nextLen)
        const dest = new THREE.Vector3().addVectors(controls.target, offset)
        if (prefersReducedMotion) {
          camera.position.copy(dest)
          controls.update()
        } else {
          gsap.to(camera.position, { x: dest.x, y: dest.y, z: dest.z, duration: 0.28, ease: 'power2.out' })
        }
      },
      reset: () => {
        cameraCtrlRef.current?.flyTo({ x: 0, y: 0, z: 0 }, 395)
      },
    }

    const glowTex = makeGlowTexture(0.2)
    const softNebulaTex = makeGlowTexture(0.06)

    // 1. 1,500 3D Deep-Space Starfield / Glial Dust Particles
    const starCount = 1500
    const starPositions = new Float32Array(starCount * 3)
    const starColors = new Float32Array(starCount * 3)
    const starPalette = [
      [0.56, 0.72, 0.99],
      [0.36, 0.9, 0.82],
      [0.76, 0.62, 0.99],
      [0.95, 0.97, 1.0],
    ]
    for (let i = 0; i < starCount; i++) {
      const u = ((i * 7919) % 10000) / 10000
      const v = ((i * 6271) % 10000) / 10000
      const r = 340 + (((i * 3571) % 10000) / 10000) * 680
      const theta = u * Math.PI * 2
      const phi = Math.acos(2 * v - 1)
      starPositions[i * 3] = Math.sin(phi) * Math.cos(theta) * r
      starPositions[i * 3 + 1] = Math.sin(phi) * Math.sin(theta) * r * 0.85
      starPositions[i * 3 + 2] = Math.cos(phi) * r
      const c = starPalette[i % starPalette.length]
      starColors[i * 3] = c[0]
      starColors[i * 3 + 1] = c[1]
      starColors[i * 3 + 2] = c[2]
    }
    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3))
    starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3))
    const starMat = new THREE.PointsMaterial({
      size: 3.4,
      map: glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const starField = new THREE.Points(starGeo, starMat)
    scene.add(starField)

    // 2. Volumetric Cortical Lobe Nebulae
    const lobeNebulae = new THREE.Group()
    for (const lobe of CORTICAL_LOBES) {
      const mat = new THREE.SpriteMaterial({
        map: softNebulaTex,
        color: new THREE.Color(lobe.color),
        transparent: true,
        opacity: lobe.id === 'core' ? 0.2 : 0.085,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
      const sp = new THREE.Sprite(mat)
      sp.position.set(lobe.center.x, lobe.center.y, lobe.center.z)
      const sc = lobe.id === 'core' ? 150 : 185
      sp.scale.set(sc, sc, 1)
      sp.userData = { lobeId: lobe.id }
      lobeNebulae.add(sp)
    }
    scene.add(lobeNebulae)

    // 3. Batched Curved 3D Axons (LineSegments)
    const maxSynapses = 450
    const totalLineVertices = maxSynapses * CURVE_SEGMENTS * 2
    const linePositions = new Float32Array(totalLineVertices * 3)
    const lineColors = new Float32Array(totalLineVertices * 3)
    const lineGeo = new THREE.BufferGeometry()
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3))
    lineGeo.setAttribute('color', new THREE.BufferAttribute(lineColors, 3))
    lineGeo.setDrawRange(0, 0)
    const lineMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const axonLines = new THREE.LineSegments(lineGeo, lineMat)
    scene.add(axonLines)

    // 4. Neuron Soma Meshes (3D lit emissive spheres) + Bioluminescent Halo Sprites
    const sharedSphereGeo = new THREE.SphereGeometry(1, 20, 20)
    const somaGroup = new THREE.Group()
    scene.add(somaGroup)
    const nodeVisuals = new Map<string, {
      mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>
      halo: THREE.Sprite
    }>()

    // 5. Pool of Action Potential Sprites
    const pulseGroup = new THREE.Group()
    scene.add(pulseGroup)
    const pulseSprites: THREE.Sprite[] = []
    for (let i = 0; i < MAX_PULSES; i++) {
      const pm = new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
      const ps = new THREE.Sprite(pm)
      ps.visible = false
      pulseGroup.add(ps)
      pulseSprites.push(ps)
    }

    // Raycaster for 3D hover & click picking
    const raycaster = new THREE.Raycaster()
    const pointerNdc = new THREE.Vector2(-99, -99)
    let downPos = { x: 0, y: 0 }

    const updatePointer = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointerNdc.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
      pointerNdc.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
    }

    const pickNodeAtPointer = (): string | null => {
      raycaster.setFromCamera(pointerNdc, camera)
      const meshes = [...nodeVisuals.values()].map(v => v.mesh).filter(m => m.visible)
      const hits = raycaster.intersectObjects(meshes, false)
      if (hits.length > 0) {
        const nid = hits[0].object.userData.nodeId as string | undefined
        return nid ?? null
      }
      return null
    }

    const onPointerDown = (ev: PointerEvent) => {
      downPos = { x: ev.clientX, y: ev.clientY }
      updatePointer(ev)
    }

    const onPointerMove = (ev: PointerEvent) => {
      updatePointer(ev)
      const hit = pickNodeAtPointer()
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab'
      if (hit !== hoveredIdRef.current) {
        setHoveredNodeId(hit)
      }
    }

    const onPointerUp = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y) > 6) return
      updatePointer(ev)
      const hit = pickNodeAtPointer()
      if (hit) {
        setSelectedNodeId(hit)
        fireFromNode(hit, 2)
      }
    }

    const onDoubleClick = (ev: PointerEvent) => {
      updatePointer(ev as unknown as PointerEvent)
      const hit = pickNodeAtPointer()
      if (hit) {
        setSelectedNodeId(hit)
        const b = bodiesRef.current.get(hit)
        if (b) cameraCtrlRef.current?.flyTo({ x: b.x, y: b.y, z: b.z }, 125)
      }
    }

    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerup', onPointerUp)
    renderer.domElement.addEventListener('dblclick', onDoubleClick as unknown as EventListener)

    const resize = () => {
      const rect = container.getBoundingClientRect()
      const w = Math.max(320, rect.width)
      const h = Math.max(300, rect.height)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h, false)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(container)

    let frameIdx = 0
    let lastAmbientPulseMs = 0
    const projVec = new THREE.Vector3()
    const camPosVec = new THREE.Vector3()

    const animate = (nowMs: number) => {
      if (disposed) return
      const tSec = nowMs / 1000
      const g = graphRef.current
      const bodies = bodiesRef.current
      const filterLobe = lobeFilterRef.current
      const selId = selectedIdRef.current
      const hovId = hoveredIdRef.current

      controls.autoRotate = autoOrbitRef.current
      controls.update()

      // Step 3D neural physics
      stepNeuralPhysics(bodies, g.synapses, tSec, !liveFiringRef.current && prefersReducedMotion)

      // Ambient resting-state neural firing (every ~220ms spawns 2 concurrent impulses when Live Firing is enabled)
      if (liveFiringRef.current && nowMs - lastAmbientPulseMs > 220 && g.synapses.length > 0) {
        lastAmbientPulseMs = nowMs
        const activeIndices: number[] = []
        g.synapses.forEach((s, idx) => {
          if (s.active) activeIndices.push(idx)
        })
        if (activeIndices.length > 0) {
          spawnSynapticPulse(activeIndices[(frameIdx * 13 + Math.floor(nowMs)) % activeIndices.length], 2)
          spawnSynapticPulse(activeIndices[(frameIdx * 29 + Math.floor(nowMs * 0.7)) % activeIndices.length], 1)
        }
      }

      // Reconcile Three.js soma meshes with current graph nodes
      const validIds = new Set<string>()
      const connectedToSel = new Set<string>()
      for (const syn of g.synapses) {
        if (syn.source === selId) connectedToSel.add(syn.target)
        if (syn.target === selId) connectedToSel.add(syn.source)
      }

      for (const node of g.nodes) {
        validIds.add(node.id)
        let vis = nodeVisuals.get(node.id)
        if (!vis) {
          const baseCol = new THREE.Color(node.color)
          const mat = new THREE.MeshStandardMaterial({
            color: baseCol,
            emissive: baseCol,
            emissiveIntensity: 0.55,
            roughness: 0.22,
            metalness: 0.12,
          })
          const mesh = new THREE.Mesh(sharedSphereGeo, mat)
          mesh.userData = { nodeId: node.id }
          const haloMat = new THREE.SpriteMaterial({
            map: glowTex,
            color: baseCol,
            transparent: true,
            opacity: 0.45,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
          const halo = new THREE.Sprite(haloMat)
          somaGroup.add(mesh)
          somaGroup.add(halo)
          vis = { mesh, halo }
          nodeVisuals.set(node.id, vis)
        }

        const body = bodies.get(node.id)
        if (!body) continue

        const inLobe = filterLobe === 'all' || node.lobe === filterLobe || node.kind === 'core'
        const isSel = node.id === selId
        const isHov = node.id === hovId
        const isConn = connectedToSel.has(node.id)
        const baseRadius = node.kind === 'core'
          ? 5.2
          : node.kind === 'lobe'
            ? 3.4
            : 0.85 + node.importance * 0.24
        const pulseScale = 1 + body.energy * 0.48 + Math.sin(tSec * 2.1 + body.phase) * 0.05
        const finalRadius = baseRadius * pulseScale * (isSel || isHov ? 1.42 : 1)

        vis.mesh.visible = true
        vis.halo.visible = true
        vis.mesh.position.set(body.x, body.y, body.z)
        vis.mesh.scale.setScalar(finalRadius)

        const [r, gr, bl] = hexToRgb01(node.color)
        const whiten = Math.min(0.7, body.energy * 0.6 + (isSel || isHov ? 0.35 : 0))
        const dim = inLobe || isSel || isConn ? 1 : 0.22
        vis.mesh.material.color.setRGB(
          (r + (1 - r) * whiten) * dim,
          (gr + (1 - gr) * whiten) * dim,
          (bl + (1 - bl) * whiten) * dim,
        )
        vis.mesh.material.emissive.setRGB(r * dim, gr * dim, bl * dim)
        vis.mesh.material.emissiveIntensity = (0.42 + body.energy * 1.35 + (isSel || isHov ? 0.65 : 0)) * dim

        vis.halo.position.set(body.x, body.y, body.z)
        const haloSize = finalRadius * (isSel || isHov ? 7.2 : 4.6 + body.energy * 3.4)
        vis.halo.scale.set(haloSize, haloSize, 1)
        vis.halo.material.color.set(node.color)
        vis.halo.material.opacity = (isSel || isHov ? 0.78 : 0.22 + body.energy * 0.55) * (inLobe || isConn ? 1 : 0.14)
      }

      for (const [id, vis] of nodeVisuals.entries()) {
        if (!validIds.has(id)) {
          somaGroup.remove(vis.mesh)
          somaGroup.remove(vis.halo)
          vis.mesh.material.dispose()
          vis.halo.material.dispose()
          nodeVisuals.delete(id)
        }
      }

      // Update curved 3D axonal tracts
      let vertOffset = 0
      const synLimit = Math.min(g.synapses.length, maxSynapses)
      const nodeColorLookup = new Map(g.nodes.map(n => [n.id, n]))

      for (let i = 0; i < synLimit; i++) {
        const syn = g.synapses[i]
        const sb = bodies.get(syn.source)
        const tb = bodies.get(syn.target)
        if (!sb || !tb) continue

        const [cx, cy, cz] = bezierMidpoint(sb.x, sb.y, sb.z, tb.x, tb.y, tb.z)
        const srcNode = nodeColorLookup.get(syn.source)
        const tgtNode = nodeColorLookup.get(syn.target)
        const [sr, sg, sbl] = hexToRgb01(srcNode?.color ?? '#6366f1')
        const [tr, tg, tbl] = hexToRgb01(tgtNode?.color ?? '#38bdf8')

        const isHighlighted = syn.source === selId || syn.target === selId || syn.source === hovId || syn.target === hovId
        const inLobe = filterLobe === 'all' || srcNode?.lobe === filterLobe || tgtNode?.lobe === filterLobe
        const energyBoost = ((sb.energy + tb.energy) * 0.5) * 0.45
        const intensity = isHighlighted
          ? 0.88
          : !inLobe
            ? 0.05
            : (syn.active ? 0.24 : 0.09) + energyBoost

        let prevPt: [number, number, number] = [sb.x, sb.y, sb.z]
        for (let seg = 1; seg <= CURVE_SEGMENTS; seg++) {
          const u1 = (seg - 1) / CURVE_SEGMENTS
          const u2 = seg / CURVE_SEGMENTS
          const nextPt = evalQuadBezier(sb.x, sb.y, sb.z, cx, cy, cz, tb.x, tb.y, tb.z, u2)

          const baseIdx = vertOffset * 3
          linePositions[baseIdx] = prevPt[0]
          linePositions[baseIdx + 1] = prevPt[1]
          linePositions[baseIdx + 2] = prevPt[2]
          linePositions[baseIdx + 3] = nextPt[0]
          linePositions[baseIdx + 4] = nextPt[1]
          linePositions[baseIdx + 5] = nextPt[2]

          lineColors[baseIdx] = (sr + (tr - sr) * u1) * intensity
          lineColors[baseIdx + 1] = (sg + (tg - sg) * u1) * intensity
          lineColors[baseIdx + 2] = (sbl + (tbl - sbl) * u1) * intensity
          lineColors[baseIdx + 3] = (sr + (tr - sr) * u2) * intensity
          lineColors[baseIdx + 4] = (sg + (tg - sg) * u2) * intensity
          lineColors[baseIdx + 5] = (sbl + (tbl - sbl) * u2) * intensity

          vertOffset += 2
          prevPt = nextPt
        }
      }
      lineGeo.setDrawRange(0, vertOffset)
      ;(lineGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true
      ;(lineGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true

      // Advance & render 3D Synaptic Action Potentials
      const activePulses = pulsesRef.current
      for (let i = activePulses.length - 1; i >= 0; i--) {
        const p = activePulses[i]
        p.t += liveFiringRef.current ? p.speed : 0.09
        const syn = g.synapses[p.synapseIndex]
        if (!syn || p.t >= 1) {
          if (syn) {
            const targetBody = bodies.get(syn.target)
            if (targetBody) targetBody.energy = 1.0
            if (p.cascadeRemaining > 0 && liveFiringRef.current) {
              const downstream: number[] = []
              g.synapses.forEach((cand, idx) => {
                if (cand.source === syn.target && cand.active) downstream.push(idx)
              })
              if (downstream.length > 0) {
                const nextIdx = downstream[(i + frameIdx) % downstream.length]
                spawnSynapticPulse(nextIdx, p.cascadeRemaining - 1)
              }
            }
          }
          activePulses.splice(i, 1)
        }
      }

      for (let i = 0; i < MAX_PULSES; i++) {
        const sp = pulseSprites[i]
        const p = activePulses[i]
        if (!p) {
          sp.visible = false
          continue
        }
        const syn = g.synapses[p.synapseIndex]
        const sb = syn ? bodies.get(syn.source) : undefined
        const tb = syn ? bodies.get(syn.target) : undefined
        if (!sb || !tb) {
          sp.visible = false
          continue
        }
        const [cx, cy, cz] = bezierMidpoint(sb.x, sb.y, sb.z, tb.x, tb.y, tb.z)
        const [px, py, pz] = evalQuadBezier(sb.x, sb.y, sb.z, cx, cy, cz, tb.x, tb.y, tb.z, p.t)
        sp.visible = true
        sp.position.set(px, py, pz)
        const env = Math.sin(p.t * Math.PI)
        const sz = 7 + env * 10
        sp.scale.set(sz, sz, 1)
        ;(sp.material as THREE.SpriteMaterial).color.set(p.color)
        ;(sp.material as THREE.SpriteMaterial).opacity = 0.35 + env * 0.65
      }

      if (!prefersReducedMotion) {
        starField.rotation.y = tSec * 0.012
        starField.rotation.x = Math.sin(tSec * 0.008) * 0.04
      }

      renderer.render(scene, camera)

      // Semantic Zoom LOD Label Projection (throttled every 3 frames for zero React jank)
      frameIdx += 1
      if (frameIdx % 3 === 0) {
        const camDist = camera.position.distanceTo(controls.target)
        const tier = resolveSemanticZoomTier(camDist)
        const rect = renderer.domElement.getBoundingClientRect()
        const width = rect.width
        const height = rect.height
        camPosVec.copy(camera.position)

        const rawCandidates: (ProjectedLabel & { dist: number; priority: number })[] = []
        for (const node of g.nodes) {
          if (filterLobe !== 'all' && node.lobe !== filterLobe && node.kind !== 'core') continue
          const b = bodies.get(node.id)
          if (!b) continue
          projVec.set(b.x, b.y, b.z)
          const distToCam = projVec.distanceTo(camPosVec)
          projVec.project(camera)
          if (projVec.z < -1 || projVec.z > 1) continue
          const sx = (projVec.x * 0.5 + 0.5) * width
          const sy = (-projVec.y * 0.5 + 0.5) * height
          if (sx < 84 || sx > width - 84 || sy < 36 || sy > height - 56) continue

          const isSel = node.id === selId
          const isHov = node.id === hovId
          const isConn = connectedToSel.has(node.id)
          if (!shouldShowNodeLabel({
            node,
            tier,
            distanceToCamera: distToCam,
            isSelected: isSel,
            isHovered: isHov,
            isConnectedToSelected: isConn,
          })) continue

          const priority = (isSel ? 1000 : 0) + (isHov ? 800 : 0) + (node.kind === 'core' ? 600 : 0) + (node.kind === 'lobe' ? 500 : 0) + node.importance * 20 - distToCam * 0.15
          rawCandidates.push({
            id: node.id,
            label: node.label,
            descriptor: node.subtitle,
            color: node.color,
            kind: node.kind,
            x: sx,
            y: sy - (node.kind === 'core' ? 18 : node.kind === 'lobe' ? 14 : 10),
            scale: Math.max(0.78, Math.min(1.08, 280 / Math.max(120, distToCam))),
            selected: isSel,
            hovered: isHov,
            showDescriptor: tier === 'micro' || isSel || isHov,
            dist: distToCam,
            priority,
          })
        }

        rawCandidates.sort((a, b) => b.priority - a.priority)
        const accepted: ProjectedLabel[] = []
        const boxes: { x1: number; y1: number; x2: number; y2: number }[] = []
        const maxLabels = tier === 'macro' ? 10 : tier === 'meso' ? 24 : 38
        for (const cand of rawCandidates) {
          if (accepted.length >= maxLabels) break
          const halfW = Math.min(125, cand.label.length * 3.6 + 18)
          const halfH = cand.showDescriptor ? 19 : 12
          const box = { x1: cand.x - halfW, y1: cand.y - halfH, x2: cand.x + halfW, y2: cand.y + halfH }
          const overlaps = !cand.selected && !cand.hovered && boxes.some(
            b => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1,
          )
          if (overlaps) continue
          boxes.push(box)
          accepted.push(cand)
        }

        setZoomTier(tier)
        setCameraDistReadout(Math.round(camDist))
        setFiringCount(activePulses.length)
        setProjectedLabels(accepted)
      }

      rafId = requestAnimationFrame(animate)
    }

    rafId = requestAnimationFrame(animate)

    return () => {
      disposed = true
      cancelAnimationFrame(rafId)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      renderer.domElement.removeEventListener('dblclick', onDoubleClick as unknown as EventListener)
      controls.dispose()
      starGeo.dispose()
      starMat.dispose()
      lineGeo.dispose()
      lineMat.dispose()
      sharedSphereGeo.dispose()
      glowTex.dispose()
      softNebulaTex.dispose()
      for (const vis of nodeVisuals.values()) {
        vis.mesh.material.dispose()
        vis.halo.material.dispose()
      }
      for (const ps of pulseSprites) {
        ;(ps.material as THREE.SpriteMaterial).dispose()
      }
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [prefersReducedMotion, rendererMode, fireFromNode, spawnSynapticPulse])

  const selectedNode = useMemo(
    () => graph.nodes.find(n => n.id === selectedNodeId) ?? graph.nodes[0],
    [graph.nodes, selectedNodeId],
  )

  const connectedNeurons = useMemo(() => {
    if (!selectedNode) return { incoming: [] as { node: NeuralNode; syn: NeuralSynapse }[], outgoing: [] as { node: NeuralNode; syn: NeuralSynapse }[] }
    const byId = new Map(graph.nodes.map(n => [n.id, n]))
    const incoming: { node: NeuralNode; syn: NeuralSynapse }[] = []
    const outgoing: { node: NeuralNode; syn: NeuralSynapse }[] = []
    for (const syn of graph.synapses) {
      if (syn.target === selectedNode.id) {
        const src = byId.get(syn.source)
        if (src) incoming.push({ node: src, syn })
      } else if (syn.source === selectedNode.id) {
        const tgt = byId.get(syn.target)
        if (tgt) outgoing.push({ node: tgt, syn })
      }
    }
    return { incoming, outgoing }
  }, [graph, selectedNode])

  const filteredDirectory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return graph.nodes.filter(n => {
      if (selectedLobe !== 'all' && n.lobe !== selectedLobe && n.kind !== 'core') return false
      if (!q) return true
      return (
        n.label.toLowerCase().includes(q) ||
        n.subtitle.toLowerCase().includes(q) ||
        n.kind.toLowerCase().includes(q) ||
        n.whyExists.toLowerCase().includes(q)
      )
    })
  }, [graph.nodes, selectedLobe, searchQuery])

  const focusNeuron = (nodeId: string, zoomDist = 145) => {
    setSelectedNodeId(nodeId)
    fireFromNode(nodeId, 2)
    const b = bodiesRef.current.get(nodeId)
    const fallbackAnchor = graph.nodes.find(n => n.id === nodeId)?.anchor
    const target = b ? { x: b.x, y: b.y, z: b.z } : fallbackAnchor
    if (target) cameraCtrlRef.current?.flyTo(target, zoomDist)
  }

  const focusLobe = (lobeId: CorticalLobeId | 'all') => {
    setSelectedLobe(lobeId)
    if (lobeId === 'all') {
      cameraCtrlRef.current?.reset()
      return
    }
    const meta = getLobeMeta(lobeId)
    setSelectedNodeId(lobeId === 'core' ? 'aria-core' : `lobe-${lobeId}`)
    cameraCtrlRef.current?.flyTo(meta.center, lobeId === 'core' ? 190 : 175)
  }

  return (
    <section
      ref={rootRef}
      className={`neural-shell panel ${expandedFullscreen ? 'neural-fullscreen' : ''}`}
      aria-label="Aria 3D Neural Mind Starfield and Live OpenTelemetry Connectome"
    >
      {/* Top Neural Telemetry & Cortical Lobe Navigation Bar */}
      <div className="neural-topbar neural-hud-enter">
        <div className="cluster">
          <span className="neural-brand-pill">
            <Brain size={16} />
            <strong>ARIA NEURAL CORTEX</strong>
          </span>
          <span className="neural-stat-pill">
            <Sparkles size={13} />
            {graph.stats.totalNeurons} Neurons · {graph.stats.totalSynapses} Synapses
          </span>
          <span className="neural-stat-pill">
            <Zap size={13} />
            {firingCount} Active Impulses · {graph.stats.otelSpans} OTel Spans
          </span>
          <span className="neural-stat-pill" title="Semantic zoom level automatically reveals deeper descriptors as you zoom closer">
            <Compass size={13} />
            LOD: {zoomTier === 'macro' ? 'Outer Starfield' : zoomTier === 'meso' ? 'Cortical Clusters' : 'Deep Synaptic Tissue'} ({cameraDistReadout}u · {rendererMode.toUpperCase()})
          </span>
          {graph.restricted && (
            <span className="neural-dlp-pill" role="status">
              <ShieldAlert size={14} />
              Guest DLP Shield Active (Internal M365 &amp; CRM Neurons Redacted)
            </span>
          )}
        </div>

        <div className="cluster">
          <label className="neural-switch-label">
            <Switch.Root
              className="switch"
              checked={liveFiring}
              onCheckedChange={setLiveFiring}
              aria-label="Live synaptic firing"
            >
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
            <span>Synaptic Firing</span>
          </label>
          <label className="neural-switch-label">
            <Switch.Root
              className="switch"
              checked={autoOrbit}
              onCheckedChange={setAutoOrbit}
              aria-label="Auto-orbit 3D starfield"
            >
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
            <span>Auto-orbit</span>
          </label>
          <label className="neural-switch-label">
            <Switch.Root
              className="switch"
              checked={guestShieldPreview}
              onCheckedChange={setGuestShieldPreview}
              aria-label="Simulate external guest DLP shield"
            >
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
            <span>Simulate Guest DLP</span>
          </label>
          <button type="button" className="neural-btn primary" onClick={fireThoughtCascade}>
            <Zap size={15} />
            Fire Synaptic Cascade
          </button>
          {companionHref && !standaloneCompanion && (
            <a className="button neural-btn" href={companionHref} target="_blank" rel="noreferrer">
              <ExternalLink size={15} />
              Open Companion Window
            </a>
          )}
          {!standaloneCompanion && (
            <button
              type="button"
              className="neural-btn"
              onClick={() => setExpandedFullscreen(v => !v)}
              aria-label={expandedFullscreen ? 'Exit fullscreen neural view' : 'Expand fullscreen neural view'}
            >
              {expandedFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              {expandedFullscreen ? 'Dock in Studio' : 'Expand Theater'}
            </button>
          )}
        </div>
      </div>

      {/* Cortical Lobe Filter & Camera Fly-To Strip */}
      <div className="neural-lobe-strip neural-hud-enter" role="toolbar" aria-label="Cortical brain lobes and zoom presets">
        <button
          type="button"
          className={`neural-lobe-pill ${selectedLobe === 'all' ? 'active' : ''}`}
          onClick={() => focusLobe('all')}
        >
          <span className="lobe-dot" style={{ background: '#f8fafc' }} />
          Whole Connectome ({graph.nodes.length})
        </button>
        {CORTICAL_LOBES.filter(l => l.id !== 'core').map(lobe => {
          const count = graph.nodes.filter(n => n.lobe === lobe.id).length
          const isActive = selectedLobe === lobe.id
          return (
            <button
              key={lobe.id}
              type="button"
              className={`neural-lobe-pill ${isActive ? 'active' : ''}`}
              onClick={() => focusLobe(lobe.id)}
            >
              <span className="lobe-dot" style={{ background: lobe.color }} />
              {lobe.shortLabel} ({count})
            </button>
          )
        })}
      </div>

      {/* Main Spatial 3D Stage + Right-Hand Memory & OpenTelemetry Inspector */}
      <div className="neural-body">
        <div ref={viewportRef} className="neural-viewport" role="region" aria-label="Interactive 3D neural starfield canvas">
          {rendererMode === 'canvas3d' && <canvas ref={fallbackCanvasRef} className="neural-fallback-canvas" />}

          {/* Projected 3-Tier Semantic LOD Labels */}
          <div className="neural-labels-layer" aria-hidden="true">
            {projectedLabels.map(lbl => (
              <button
                key={lbl.id}
                type="button"
                tabIndex={-1}
                onClick={() => focusNeuron(lbl.id, 130)}
                className={`neural-projected-label ${lbl.selected ? 'is-selected' : ''} ${lbl.hovered ? 'is-hovered' : ''} ${lbl.kind === 'core' || lbl.kind === 'lobe' ? 'is-hub' : ''}`}
                style={{
                  transform: `translate3d(${Math.round(lbl.x)}px, ${Math.round(lbl.y)}px, 0) translate(-50%, -100%) scale(${lbl.scale.toFixed(2)})`,
                  borderColor: lbl.selected ? lbl.color : undefined,
                }}
              >
                <span className="neural-label-row">
                  <span className="lobe-dot" style={{ background: lbl.color }} />
                  <span className="neural-label-title">{lbl.label}</span>
                </span>
                {lbl.showDescriptor && lbl.descriptor && (
                  <span className="neural-label-desc">{lbl.descriptor}</span>
                )}
              </button>
            ))}
          </div>

          {/* Floating Viewport Camera Controls (Outer Starfield <-> Deep Synapse Zoom) */}
          <div className="neural-camera-hud">
            <button
              type="button"
              className="neural-cam-btn"
              onClick={() => cameraCtrlRef.current?.flyTo({ x: 0, y: 0, z: 0 }, 510)}
              title="Zoom out to Outer Starfield overview"
            >
              Outer Starfield
            </button>
            <button
              type="button"
              className="neural-cam-btn"
              onClick={() => cameraCtrlRef.current?.dollyBy(0.74)}
              aria-label="Zoom closer into neural tissue"
            >
              <ZoomIn size={15} />
            </button>
            <button
              type="button"
              className="neural-cam-btn"
              onClick={() => cameraCtrlRef.current?.dollyBy(1.32)}
              aria-label="Zoom out toward starfield"
            >
              <ZoomOut size={15} />
            </button>
            <button
              type="button"
              className="neural-cam-btn"
              onClick={() => selectedNode && focusNeuron(selectedNode.id, 108)}
              title="Dive inside selected neuron's synaptic neighborhood"
            >
              <Crosshair size={15} />
              Deep Dive
            </button>
            <button
              type="button"
              className="neural-cam-btn"
              onClick={() => cameraCtrlRef.current?.reset()}
              aria-label="Reset 3D camera"
            >
              <RotateCcw size={15} />
            </button>
          </div>

          <div className="neural-hint-bar">
            Drag to orbit 360° · Scroll/pinch to zoom from outer starfield into individual synaptic descriptors · Click any glowing orb to inspect memory &amp; OpenTelemetry metadata
          </div>
        </div>

        {/* Right-Hand Deep Neuron Memory, Causal Provenance & OpenTelemetry Inspector */}
        <aside className="neural-inspector" aria-label="Selected neuron memory and OpenTelemetry inspector">
          {selectedNode && (
            <div className="neural-inspector-card">
              <div className="cluster" style={{ justifyContent: 'space-between' }}>
                <span className="neural-kind-badge" style={{ borderColor: selectedNode.color, color: selectedNode.color }}>
                  {selectedNode.kind.toUpperCase()} · IMPORTANCE {selectedNode.importance}/10
                </span>
                <span className={`neural-gov-badge gov-${selectedNode.governance}`}>
                  {selectedNode.governance}
                </span>
              </div>

              <h3>{selectedNode.label}</h3>
              <p className="neural-sub">{selectedNode.subtitle}</p>

              <div className="cluster">
                <button type="button" className="neural-btn" onClick={() => focusNeuron(selectedNode.id, 105)}>
                  <Crosshair size={14} />
                  Zoom to Orb
                </button>
                <button type="button" className="neural-btn" onClick={() => fireFromNode(selectedNode.id, 2)}>
                  <Activity size={14} />
                  Pulse Receptors
                </button>
              </div>

              <div className="neural-meta-block">
                <div className="neural-meta-label">Why This Neuron / Memory Exists</div>
                <p>{selectedNode.whyExists}</p>
              </div>

              <div className="neural-meta-block">
                <div className="neural-meta-label">What Aria Uses It For</div>
                <p>{selectedNode.usedFor}</p>
              </div>

              {selectedNode.telemetry && (
                <div className="neural-meta-block neural-otel-box">
                  <div className="neural-meta-label">OpenTelemetry &amp; Audit Metadata</div>
                  <dl className="neural-kv">
                    {selectedNode.telemetry.source && <><dt>Source</dt><dd>{selectedNode.telemetry.source}</dd></>}
                    {selectedNode.telemetry.operation && <><dt>Operation</dt><dd>{selectedNode.telemetry.operation}</dd></>}
                    {selectedNode.telemetry.durationMs !== undefined && <><dt>Latency</dt><dd>{selectedNode.telemetry.durationMs} ms</dd></>}
                    {selectedNode.telemetry.traceId && <><dt>W3C Trace</dt><dd><code>{selectedNode.telemetry.traceId.slice(0, 16)}…</code></dd></>}
                    {selectedNode.telemetry.spanId && <><dt>Span ID</dt><dd><code>{selectedNode.telemetry.spanId}</code></dd></>}
                    {selectedNode.telemetry.correlationId && <><dt>Correlation</dt><dd><code>{selectedNode.telemetry.correlationId.slice(0, 18)}…</code></dd></>}
                  </dl>
                  {selectedNode.telemetry.attributes && Object.keys(selectedNode.telemetry.attributes).length > 0 && (
                    <pre className="neural-attr-pre">{JSON.stringify(selectedNode.telemetry.attributes, null, 2)}</pre>
                  )}
                </div>
              )}

              <div className="neural-meta-block">
                <div className="neural-meta-label">
                  Connected Synapses ({connectedNeurons.incoming.length} in · {connectedNeurons.outgoing.length} out)
                </div>
                <div className="neural-synapse-chips">
                  {[...connectedNeurons.incoming.slice(0, 6), ...connectedNeurons.outgoing.slice(0, 6)].map(({ node, syn }) => (
                    <button
                      key={syn.id}
                      type="button"
                      className="neural-syn-chip"
                      onClick={() => focusNeuron(node.id, 130)}
                    >
                      <span className="lobe-dot" style={{ background: node.color }} />
                      <span>{node.label.slice(0, 26)}</span>
                      <small>{syn.label}</small>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Keyboard-Accessible Neural Search & Directory */}
          <div className="neural-directory">
            <label className="neural-search-box">
              <Search size={14} />
              <input
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search memories, skills, people, OTel spans…"
                aria-label="Search neural starfield nodes"
              />
            </label>
            <div className="neural-dir-list" role="listbox" aria-label="Accessible neural directory">
              {filteredDirectory.slice(0, 45).map(n => (
                <button
                  key={n.id}
                  type="button"
                  role="option"
                  aria-selected={n.id === selectedNode?.id}
                  className={`neural-dir-item ${n.id === selectedNode?.id ? 'active' : ''}`}
                  onClick={() => focusNeuron(n.id, 135)}
                >
                  <span className="lobe-dot" style={{ background: n.color }} />
                  <span className="neural-dir-text">
                    <strong>{n.label}</strong>
                    <small>{getLobeMeta(n.lobe).shortLabel} · {n.status}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </section>
  )
}
