/** The Archymedes mark (an open triangle with a blue stroke) and letter-spaced wordmark. */
export function Logo({ word = true }: { word?: boolean }) {
  return (
    <span className="logo">
      <svg className="logo-mark" viewBox="0 0 32 32" aria-hidden="true">
        <path d="M14.5 27H4.5L16 6.5 25.2 23" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M24.2 28.2 28 23.2" fill="none" stroke="var(--logo-accent, #3d8fe6)" strokeWidth="3.4" strokeLinecap="round" />
      </svg>
      {word && <span className="logo-word">Archymedes</span>}
    </span>
  );
}
