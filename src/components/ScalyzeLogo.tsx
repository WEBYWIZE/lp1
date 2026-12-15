import { useState } from 'react';

const TRANSPARENT_LOGO_PATH =
  '/assets/aistudio/scalyze-logo-transparent.png';

export function ScalyzeLogo() {
  const [imgFailed, setImgFailed] = useState(false);

  if (imgFailed) {
    return (
      <span
        className="inline-flex items-center font-display text-lg sm:text-xl font-extrabold tracking-[0.2em] text-[#121224] select-none whitespace-nowrap shrink-0"
        aria-label="SCALYZE"
      >
        SCALYZE
      </span>
    );
  }

  return (
    <img
      src={TRANSPARENT_LOGO_PATH}
      alt="SCALYZE"
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className="block h-[20px] sm:h-[24px] w-auto object-contain select-none shrink-0"
    />
  );
}
