// Фирменный значок Android (робот) для ссылок на APK.
export default function AndroidIcon(props) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <g stroke="#3DDC84" strokeWidth="1" strokeLinecap="round">
        <line x1="9.4" y1="5.4" x2="8.2" y2="3.4" />
        <line x1="14.6" y1="5.4" x2="15.8" y2="3.4" />
      </g>
      <g fill="#3DDC84">
        <path d="M7 10.5a5 5 0 0 1 10 0v.8H7z" />
        <rect x="7" y="12" width="10" height="7.6" rx="1.8" />
        <rect x="4.1" y="12" width="1.9" height="6.4" rx="0.95" />
        <rect x="18" y="12" width="1.9" height="6.4" rx="0.95" />
        <rect x="8.9" y="19.2" width="1.9" height="3.6" rx="0.95" />
        <rect x="13.2" y="19.2" width="1.9" height="3.6" rx="0.95" />
      </g>
      <circle cx="10" cy="8.6" r="0.6" fill="#0b0b0b" />
      <circle cx="14" cy="8.6" r="0.6" fill="#0b0b0b" />
    </svg>
  );
}