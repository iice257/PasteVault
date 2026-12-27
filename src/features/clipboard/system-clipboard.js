// Reads images or text directly from the system clipboard for one-tap Paste buttons.
export async function readSystemClipboard() {
  if (typeof navigator === "undefined" || !navigator.clipboard) {
    throw new Error("Clipboard read is unavailable.");
  }

  if (typeof navigator.clipboard.read === "function") {
    try {
      const items = await navigator.clipboard.read();
      const files = [];
      let text = "";

      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const ext = imageType.split("/")[1]?.replace("jpeg", "jpg").replace(/[^a-z0-9]/gi, "") || "png";
          files.push(new File([blob], `image.${ext}`, { type: imageType }));
          continue;
        }
        if (!text && item.types.includes("text/plain")) {
          const blob = await item.getType("text/plain");
          text = await blob.text();
        }
      }

      if (files.length || text) {
        return { files, text };
      }
    } catch (error) {
      if (error?.name === "NotAllowedError" && typeof navigator.clipboard.readText !== "function") {
        throw error;
      }
    }
  }

  if (typeof navigator.clipboard.readText === "function") {
    const text = await navigator.clipboard.readText();
    return { files: [], text };
  }

  throw new Error("Clipboard read is unavailable.");
}
