import type { PointerEvent } from "react";

function detectVolumeControl() {
  if (typeof document === "undefined") {
    return true;
  }
  const probe = document.createElement("audio");
  probe.volume = 0.5;
  return probe.volume === 0.5;
}

export const canSetVolume = detectVolumeControl();

export function seekFromPointer(event: PointerEvent<HTMLInputElement>, apply: (value: number) => void) {
  if (event.pointerType === "mouse") {
    return;
  }
  const input = event.currentTarget;
  const rect = input.getBoundingClientRect();
  if (rect.width === 0) {
    return;
  }
  const min = Number(input.min || 0);
  const max = Number(input.max || 1);
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  apply(min + ratio * (max - min));
}

export function describeClient(name: string | null) {
  if (!name) {
    return "Неизвестное устройство";
  }
  if (!name.startsWith("Mozilla/")) {
    return name;
  }
  const os = /iPhone/.test(name)
    ? "iPhone"
    : /iPad/.test(name)
      ? "iPad"
      : /Android/.test(name)
        ? "Android"
        : /Mac OS X|Macintosh/.test(name)
          ? "Mac"
          : /Windows/.test(name)
            ? "Windows"
            : /Linux/.test(name)
              ? "Linux"
              : null;
  const browser = /Edg\//.test(name)
    ? "Edge"
    : /YaBrowser/.test(name)
      ? "Яндекс Браузер"
      : /Firefox|FxiOS/.test(name)
        ? "Firefox"
        : /Chrome|CriOS/.test(name)
          ? "Chrome"
          : /Safari/.test(name)
            ? "Safari"
            : /iPhone|iPad/.test(name)
              ? "Приложение на экране «Домой»"
              : "Браузер";
  return os ? `${browser} · ${os}` : browser;
}
