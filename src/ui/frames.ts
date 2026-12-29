/** Runs before React, which could miss frames that load early. Frames without an address load too, but have nothing in them. */
export const markFrames = `document.addEventListener("load",({target:t})=>{if(t.tagName==="IFRAME"&&t.hasAttribute("src"))t.dataset.loaded=""},true);`;
