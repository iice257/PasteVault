// Shared limits for encrypted file and image attachments. Keep in sync with api/_files.js.
// Up to 10 MB for a single image/file or total across the clipboard.
export const maxFileBytes = 10 * 1024 * 1024;
export const gcmTagBytes = 16;
export const maxCipherBytes = maxFileBytes + gcmTagBytes;
export const maxAttachmentsPerClip = 10;
export const maxClipboardFileBytes = 10 * 1024 * 1024;
export const maxClipboardFiles = 10;
export const fileRetentionDays = 7;
