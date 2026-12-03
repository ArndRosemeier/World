/**
 * The eagle's eye: a camera circling a point on the ground, from a few metres to beyond the whole map.
 *
 *  - wheel: zoom towards the point under the cursor (exponential, so every height zooms at the same pace)
 *  - left drag: pan (the ground under the cursor follows it)
 *  - right drag (or shift + left drag): turn and tilt
 */
import { PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three/webgpu';

const GROUND = new Plane(new Vector3(0, 1, 0), 0);
export const MIN_DIST = 4;
export const MAX_DIST = 60_000;

export class EagleCamera {
  readonly camera = new PerspectiveCamera(50, 1, 0.1, 200_000);
  /** The point on the ground it looks at, its distance from it, its heading and its angle above the ground. */
  target = new Vector3(0, 0, 0);
  dist = 30_000;
  yaw = 0;
  pitch = 1.05;

  private readonly ray = new Raycaster();
  private readonly ndc = new Vector2();
  private drag: { mode: 'pan' | 'turn'; x: number; y: number; grab: Vector3 | null } | null = null;

  constructor(private readonly el: HTMLElement) {
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.update();
  }

  /** Height of the eye above the ground, metres. */
  get height(): number {
    return this.camera.position.y;
  }

  resize(w: number, h: number): void {
    this.camera.aspect = w / h;
    this.update();
  }

  /** Places the camera from target, distance, heading and tilt. */
  update(): void {
    const c = Math.cos(this.pitch);
    this.camera.position.set(
      this.target.x + this.dist * c * Math.sin(this.yaw),
      this.target.y + this.dist * Math.sin(this.pitch),
      this.target.z + this.dist * c * Math.cos(this.yaw),
    );
    this.camera.lookAt(this.target);
    this.camera.near = Math.min(10, Math.max(0.05, this.dist * 0.002));
    this.camera.far = this.dist * 8 + 50_000;
    this.camera.updateProjectionMatrix();
  }

  /** The ground point under the pixel (x, y) of the element, or null above the horizon. */
  groundAt(x: number, y: number, out = new Vector3()): Vector3 | null {
    const r = this.el.getBoundingClientRect();
    this.ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    return this.ray.ray.intersectPlane(GROUND, out);
  }

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const before = this.groundAt(e.clientX, e.clientY);
    const f = Math.exp(Math.max(-0.6, Math.min(0.6, e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015))));
    this.dist = Math.min(MAX_DIST, Math.max(MIN_DIST, this.dist * f));
    this.update();
    // Keep the point under the cursor under the cursor.
    const after = before && this.groundAt(e.clientX, e.clientY);
    if (before && after) { this.target.add(before.sub(after)); this.clampTarget(); this.update(); }
  };

  private readonly onDown = (e: PointerEvent): void => {
    const turn = e.button === 2 || (e.button === 0 && e.shiftKey);
    if (e.button !== 0 && e.button !== 2) return;
    this.el.setPointerCapture(e.pointerId);
    this.drag = { mode: turn ? 'turn' : 'pan', x: e.clientX, y: e.clientY, grab: turn ? null : this.groundAt(e.clientX, e.clientY) };
  };

  private readonly onMove = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d) return;
    if (d.mode === 'turn') {
      this.yaw -= (e.clientX - d.x) * 0.005;
      this.pitch = Math.min(1.55, Math.max(0.12, this.pitch + (e.clientY - d.y) * 0.004));
      d.x = e.clientX; d.y = e.clientY;
      this.update();
      return;
    }
    const now = d.grab && this.groundAt(e.clientX, e.clientY);
    if (d.grab && now) { this.target.add(d.grab.clone().sub(now)); this.clampTarget(); this.update(); }
  };

  private readonly onUp = (e: PointerEvent): void => {
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);
    this.drag = null;
  };

  /** The eye may wander a little past the map, not off into nothing. */
  private clampTarget(): void {
    const lim = MAX_DIST;
    this.target.x = Math.min(lim, Math.max(-lim, this.target.x));
    this.target.z = Math.min(lim, Math.max(-lim, this.target.z));
    this.target.y = 0;
  }
}
