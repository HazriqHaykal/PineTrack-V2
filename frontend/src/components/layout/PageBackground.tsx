/**
 * The page surface behind every admin and worker page: pale mint to white, a faint green glow
 * top-right and bottom-left, and a barely visible dot pattern. Purely decorative and fixed to
 * the viewport, so it never moves with the content or affects layout.
 */
export default function PageBackground() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      style={{ background: 'linear-gradient(180deg, #f0fdf4 0%, #ffffff 75%)' }}>
      <div className="absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full"
        style={{ background: 'radial-gradient(closest-side, rgba(34,197,94,.13), transparent)' }} />
      <div className="absolute -bottom-48 -left-40 h-[460px] w-[460px] rounded-full"
        style={{ background: 'radial-gradient(closest-side, rgba(34,197,94,.08), transparent)' }} />
      <div className="absolute inset-0"
        style={{ backgroundImage: 'radial-gradient(rgba(20,83,45,.07) 1px, transparent 1px)', backgroundSize: '22px 22px' }} />
    </div>
  )
}
