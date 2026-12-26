/**
 * The ferret's face and the name, for signed-in pages and small headers. Pages with room show the ferret at its laptop
 * instead (`LogoMark`, components/landing/Glyphs). docs/brand.md says which goes where.
 */
export function Brand({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      {/* SVG gains nothing from the image optimizer, so it stays a plain <img>. */}
      <img src="/icon.svg" width={size} height={size} alt="" className="flex-none" />
      <span style={{ font: `800 ${Math.round(size * 0.68)}px/1 Inter, system-ui, sans-serif`, letterSpacing: "-.03em" }}>Ferreto</span>
    </span>
  );
}
