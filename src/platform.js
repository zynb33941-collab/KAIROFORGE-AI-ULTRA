// Copy, save and share: native plugins in the installed app, browser APIs on the web.
import {Filesystem, Directory} from "@capacitor/filesystem";
import {Share} from "@capacitor/share";
import {isNative} from "./api.js";

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard API refuses without a fresh tap (a spoken "copy that").
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) throw new Error("copy failed");
  }
}

const textBlob = (text) => new Blob([text], {type:"text/plain;charset=utf-8"});

/** item: {name, text} or {name, url} where url is a data: or https: picture. */
async function toBlob({text, url}) {
  return url ? (await fetch(url)).blob() : textBlob(text);
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.split(",")[1]);
  reader.onerror = reject;
  reader.readAsDataURL(blob);
});

async function writeNative(item, directory) {
  const {uri} = await Filesystem.writeFile({path:item.name, data:await toBase64(await toBlob(item)), directory, recursive:true});
  return uri;
}

export async function save(item) {
  if (isNative) {
    await writeNative(item, Directory.Documents);
    return;
  }
  const url = URL.createObjectURL(await toBlob(item));
  const link = document.createElement("a");
  link.href = url;
  link.download = item.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Returns "shared", or "saved"/"copied" when the device cannot share. */
export async function share(item) {
  if (isNative) {
    await Share.share({files:[await writeNative(item, Directory.Cache)]});
    return "shared";
  }
  const blob = await toBlob(item);
  const file = new File([blob], item.name, {type:blob.type});
  if (navigator.canShare?.({files:[file]})) {
    await navigator.share({files:[file]});
    return "shared";
  }
  if (item.url) { await save(item); return "saved"; }
  await copyText(item.text);
  return "copied";
}
