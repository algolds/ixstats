/** How the shapes behave: `perArea` is per 400×400 px, sizes are radii in px, speed is px per second. */
interface DriftOptions {
  perArea: number;
  minRadius: number;
  maxRadius: number;
  speed: number;
}

interface Particle {
  image: HTMLImageElement;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  phase: number;
}

const between = (min: number, max: number) => min + Math.random() * (max - min);

/** Moves along one axis; a shape fully past an edge comes back in from the other side. */
export function drift(position: number, step: number, length: number, radius: number): number {
  const next = position + step;
  if (next > length + radius) return -radius;
  if (next < -radius) return length + radius;
  return next;
}

/** Draws slowly drifting shapes on `canvas` while it is on screen. Returns the stop function. */
export function startDrift(
  canvas: HTMLCanvasElement,
  shapes: string[],
  { perArea, minRadius, maxRadius, speed }: DriftOptions
): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};

  const images = shapes.map((src) => Object.assign(new Image(), { src }));
  const particles: Particle[] = [];
  let width = 0;
  let height = 0;
  let frame = 0;
  let last = 0;

  const spawn = (): Particle => {
    const heading = between(0, 2 * Math.PI);
    const pace = between(0.2, 1) * speed;
    return {
      image: images[Math.floor(Math.random() * images.length)]!,
      x: between(0, width),
      y: between(0, height),
      vx: Math.cos(heading) * pace,
      vy: Math.sin(heading) * pace,
      angle: between(0, 2 * Math.PI),
      spin: between(-1, 1),
      phase: between(0, 2 * Math.PI),
    };
  };

  const resize = () => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * devicePixelRatio);
    canvas.height = Math.round(height * devicePixelRatio);
    const count = Math.ceil((perArea * width * height) / 400 ** 2);
    particles.length = Math.min(particles.length, count);
    while (particles.length < count) particles.push(spawn());
  };

  const draw = (now: number) => {
    // A long gap (hidden tab, off screen) counts as one short step
    const seconds = Math.min(now - last, 50) / 1000;
    last = now;
    context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    for (const particle of particles) {
      const pulse = (1 + Math.sin(now / 1000 + particle.phase)) / 2;
      const radius = minRadius + (maxRadius - minRadius) * pulse;
      particle.x = drift(particle.x, particle.vx * seconds, width, maxRadius);
      particle.y = drift(particle.y, particle.vy * seconds, height, maxRadius);
      particle.angle += particle.spin * seconds;
      context.save();
      context.translate(particle.x, particle.y);
      context.rotate(particle.angle);
      context.globalAlpha = 0.2 + 0.6 * pulse;
      context.drawImage(particle.image, -radius, -radius, 2 * radius, 2 * radius);
      context.restore();
    }
    frame = requestAnimationFrame(draw);
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  const visibilityObserver = new IntersectionObserver((entries) => {
    cancelAnimationFrame(frame);
    if (entries.at(-1)?.isIntersecting) frame = requestAnimationFrame(draw);
  });
  visibilityObserver.observe(canvas);

  return () => {
    cancelAnimationFrame(frame);
    resizeObserver.disconnect();
    visibilityObserver.disconnect();
  };
}
