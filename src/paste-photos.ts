import { validatePhotos } from "./ticket-submission.ts";

const isImageItem = (item: DataTransferItem) => item.kind === "file" && item.type.startsWith("image/");
const isImageFile = (file: File) => file.type.startsWith("image/");

export function hasClipboardPhotos(clipboard: Pick<DataTransfer, "items" | "files">): boolean {
  return Array.from(clipboard.items).some(isImageItem) || Array.from(clipboard.files).some(isImageFile);
}

export function pastedPhotos(items: ArrayLike<DataTransferItem>, files: ArrayLike<File> = []): File[] {
  const images = Array.from(items).filter(isImageItem)
    .map(item => item.getAsFile()).filter((file): file is File => file !== null);
  // Some clipboard implementations expose images through files instead of items.
  const photos = images.length ? images : Array.from(files).filter(isImageFile);
  return photos.map(file => new File([file], `Screenshot-${Date.now()}-${crypto.randomUUID().slice(0,8)}.${file.type === "image/jpeg" ? "jpg" : file.type === "image/webp" ? "webp" : "png"}`, { type: file.type }));
}

export function appendPhotos(current: File[], additions: File[]) {
  const next = [...current, ...additions];
  validatePhotos(next);
  return next;
}
