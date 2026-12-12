export default function Logo({ size = 28 }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="#0d3a44" />
      <circle cx="16" cy="16" r="9.5" fill="none" stroke="#fff" strokeWidth="2.6" />
      <circle cx="16" cy="16" r="4.2" fill="#ff7a45" />
      <path d="M23 23l4 4" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" />
    </svg>
  );
}
