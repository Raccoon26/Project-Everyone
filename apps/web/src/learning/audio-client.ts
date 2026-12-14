const initialized = new WeakSet<Element>();

export function setupAudio(
  root: ParentNode,
  messages?: { speed?: string; unavailable?: string },
) {
  for (const group of root.querySelectorAll("[data-media-audio]")) {
    const audio = group.querySelector("audio");
    const speed = group.querySelector("select");
    const label = group.querySelector("label");
    const status = group.querySelector<HTMLElement>("[role=status]");
    if (!audio || !speed || !label || !status || initialized.has(group))
      continue;
    initialized.add(group);
    const caption = label.querySelector("[data-media-speed-label]");
    if (caption && messages?.speed) caption.textContent = messages.speed;
    if (messages?.unavailable) status.textContent = messages.unavailable;
    label.hidden = false;
    speed.addEventListener("change", () => {
      audio.playbackRate = Number(speed.value);
    });
    audio.addEventListener("error", () => {
      status.hidden = false;
    });
    audio.addEventListener("canplay", () => {
      status.hidden = true;
    });
  }
}
