/**
 * Compresses an uploaded image file on an HTML5 Canvas into a lightweight Data URL
 * so multiple product photos can persist reliably in IndexedDB without bloating storage.
 */
export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 480,
  quality = 0.78,
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error(`الملف "${file.name}" ليس صورة صالحة`);
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('تعذر قراءة ملف الصورة'));
      }
    };
    reader.onerror = () => reject(new Error('فشل تحميل الصورة من الجهاز'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return rawDataUrl;
  }

  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width <= 0 || height <= 0) {
        reject(new Error('أبعاد الصورة غير صالحة'));
        return;
      }

      if (width > maxDimension || height > maxDimension) {
        if (width >= height) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        } else {
          width = Math.round((width * maxDimension) / height);
          height = maxDimension;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const compressed = canvas.toDataURL('image/jpeg', quality);
      resolve(compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
    };
    img.onerror = () => reject(new Error(`تعذر معالجة الصورة: ${file.name}`));
    img.src = rawDataUrl;
  });
}

/**
 * Compresses an uploaded company logo while preserving transparency (PNG/WebP)
 * so it looks crisp on thermal receipts and invoice headers.
 */
export async function compressLogoFileToDataUrl(file: File, maxDimension = 320): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error(`الملف "${file.name}" ليس صورة شعار صالحة`);
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('تعذر قراءة ملف الشعار'));
      }
    };
    reader.onerror = () => reject(new Error('فشل تحميل الشعار من الجهاز'));
    reader.readAsDataURL(file);
  });

  if (file.type === 'image/svg+xml' || typeof document === 'undefined' || typeof Image === 'undefined') {
    return rawDataUrl;
  }

  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width <= 0 || height <= 0) {
        reject(new Error('أبعاد الشعار غير صالحة'));
        return;
      }

      if (width > maxDimension || height > maxDimension) {
        if (width >= height) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        } else {
          width = Math.round((width * maxDimension) / height);
          height = maxDimension;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const outputMime = file.type === 'image/png' || file.type === 'image/webp' ? 'image/png' : 'image/jpeg';
      const compressed = canvas.toDataURL(outputMime, 0.88);
      resolve(compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
    };
    img.onerror = () => reject(new Error(`تعذر معالجة الشعار: ${file.name}`));
    img.src = rawDataUrl;
  });
}

export function isSafeImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed || /[\u0000-\u001F\u007F"'<>]/.test(trimmed)) {
    return false;
  }
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/')) {
    return !/\s/.test(trimmed);
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif|avif|x-icon);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return true;
  }
  if (trimmed.toLowerCase().startsWith('data:image/svg+xml')) {
    // Allow static SVG icons/logos only when free of script/event-handler directives
    const lower = (() => {
      try {
        return decodeURIComponent(trimmed).toLowerCase();
      } catch {
        return trimmed.toLowerCase();
      }
    })();
    if (
      lower.includes('<script') ||
      lower.includes('javascript:') ||
      lower.includes('<foreignobject') ||
      /\bon[a-z]+\s*=/.test(lower)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export const MAX_CLOUD_PRODUCT_IMAGE_COUNT = 8;
export const MAX_CLOUD_PRODUCT_IMAGE_URL_LENGTH = 500;
export const MAX_CLOUD_PRODUCT_IMAGE_DATA_URL_LENGTH = 160_000;
export const MAX_CLOUD_PRODUCT_IMAGES_TOTAL_LENGTH = 650_000;

/**
 * Compresses a product photo aggressively enough to persist reliably in both
 * IndexedDB and Firestore without breaching Firestore's 1 MiB document size limit.
 */
export async function compressProductImageFileToDataUrl(file: File): Promise<string> {
  let compressed = await compressImageFileToDataUrl(file, 420, 0.72);
  if (compressed.length > 140_000) {
    compressed = await compressImageFileToDataUrl(file, 320, 0.58);
  }
  if (compressed.length > MAX_CLOUD_PRODUCT_IMAGE_DATA_URL_LENGTH) {
    compressed = await compressImageFileToDataUrl(file, 240, 0.5);
  }
  return compressed;
}

/**
 * Keeps safe external/relative image URLs and compact compressed data:image/ URLs
 * when syncing product docs to Firestore, enforcing per-image and total byte budgets
 * so the product document stays safely below Firestore's 1 MiB limit.
 */
export function filterCloudSyncImages(images?: string[]): string[] | undefined {
  if (!images || images.length === 0) return undefined;
  const kept: string[] = [];
  let totalLength = 0;

  for (const raw of images) {
    if (kept.length >= MAX_CLOUD_PRODUCT_IMAGE_COUNT) break;
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const isHttpOrRelative =
      trimmed.startsWith('https://') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('/');
    const isDataImage = trimmed.startsWith('data:image/');

    if (isHttpOrRelative && trimmed.length <= MAX_CLOUD_PRODUCT_IMAGE_URL_LENGTH) {
      if (totalLength + trimmed.length > MAX_CLOUD_PRODUCT_IMAGES_TOTAL_LENGTH) continue;
      kept.push(trimmed);
      totalLength += trimmed.length;
    } else if (isDataImage && trimmed.length <= MAX_CLOUD_PRODUCT_IMAGE_DATA_URL_LENGTH) {
      if (totalLength + trimmed.length > MAX_CLOUD_PRODUCT_IMAGES_TOTAL_LENGTH) continue;
      kept.push(trimmed);
      totalLength += trimmed.length;
    }
  }

  return kept.length > 0 ? kept : undefined;
}

export interface ExpenseAttachmentPayload {
  attachmentName: string;
  attachmentMimeType: string;
  attachmentSizeBytes: number;
  attachmentDataUrl: string;
}

const MAX_EXPENSE_ATTACHMENT_RAW_BYTES = 450 * 1024;
const MAX_EXPENSE_ATTACHMENT_DATA_URL_LENGTH = 650000;

export function isSafeAttachmentSrc(src?: string): boolean {
  if (!src) return false;
  const trimmed = src.trim();
  if (!trimmed || /[\u0000-\u001F\u007F"'<>]/.test(trimmed)) {
    return false;
  }
  if (/^data:application\/pdf(?:;[a-z0-9=_-]+)*;base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('data:image/')) {
    return isSafeImageSrc(trimmed);
  }
  return false;
}

export function formatFileSizeLabel(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function readExpenseAttachmentFile(file: File): Promise<ExpenseAttachmentPayload> {
  const isImage = file.type.startsWith('image/');
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  if (!isImage && !isPdf) {
    throw new Error('نوع الملف غير مدعوم. يرجى إرفاق صورة (JPG / PNG / WebP) أو ملف PDF.');
  }

  let dataUrl: string;
  let mimeType: string;

  if (isImage) {
    dataUrl = await compressImageFileToDataUrl(file, 960, 0.72);
    if (dataUrl.length > MAX_EXPENSE_ATTACHMENT_DATA_URL_LENGTH) {
      dataUrl = await compressImageFileToDataUrl(file, 680, 0.6);
    }
    mimeType = dataUrl.startsWith('data:image/png')
      ? 'image/png'
      : dataUrl.startsWith('data:image/webp')
      ? 'image/webp'
      : 'image/jpeg';
  } else {
    if (file.size > MAX_EXPENSE_ATTACHMENT_RAW_BYTES) {
      throw new Error('حجم ملف PDF كبير جداً (الحد الأقصى 450 KB للحفظ السريع في قاعدة البيانات).');
    }
    dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('تعذر قراءة ملف PDF'));
        }
      };
      reader.onerror = () => reject(new Error('فشل تحميل ملف PDF من الجهاز'));
      reader.readAsDataURL(file);
    });
    mimeType = 'application/pdf';
  }

  if (dataUrl.length > MAX_EXPENSE_ATTACHMENT_DATA_URL_LENGTH) {
    throw new Error('حجم المستند بعد المعالجة يتجاوز الحد المسموح (650 KB). يرجى اختيار صورة أو ملف أصغر.');
  }

  const cleanName = file.name.trim().slice(0, 160) || (isPdf ? 'expense.pdf' : 'expense.jpg');
  const approxBytes = Math.round((dataUrl.length - (dataUrl.indexOf(',') + 1)) * 0.75);

  return {
    attachmentName: cleanName,
    attachmentMimeType: mimeType,
    attachmentSizeBytes: Math.max(0, Math.min(500000, approxBytes || file.size)),
    attachmentDataUrl: dataUrl,
  };
}

