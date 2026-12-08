const path = require('node:path');
const sharp = require('sharp');
const { isAllowedUpload } = require('../config/localMusic');
const { UploadValidationError } = require('../middleware/uploadGuard');

const VOICE_MAX_SECONDS = 60;
const SAMPLE_RATE_MAX = 48000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_MEDIA_BYTES = VOICE_MAX_SECONDS * SAMPLE_RATE_MAX * 4 + 64 * 1024;
const IMAGE_FORMATS = new Map([
  ['.jpg', { mime: 'image/jpeg', format: 'jpeg', extension: 'jpg' }],
  ['.jpeg', { mime: 'image/jpeg', format: 'jpeg', extension: 'jpg' }],
  ['.png', { mime: 'image/png', format: 'png', extension: 'png' }],
  ['.webp', { mime: 'image/webp', format: 'webp', extension: 'webp' }],
]);

function declaredFormat(file) {
  const extension = path.extname(file.originalname).toLowerCase();
  const image = IMAGE_FORMATS.get(extension);
  if (image?.mime === file.mimetype) return { ...image, kind: 'image' };
  if (
    extension === '.wav' &&
    (isAllowedUpload(extension, file.mimetype) || file.mimetype === 'audio/vnd.wave')
  )
    return { kind: 'voice', format: 'wav', mime: 'audio/wav', extension: 'wav' };
  throw new UploadValidationError('只支持 JPG、PNG、WebP 图片或 WAV 语音');
}

function invalidWave() {
  return new UploadValidationError('请选择有效的 PCM 语音 WAV 文件');
}

function decodeWave(buffer) {
  const isTag = (offset, tag) => buffer.subarray(offset, offset + 4).equals(Buffer.from(tag));
  if (
    buffer.length < 44 ||
    !isTag(0, 'RIFF') ||
    !isTag(8, 'WAVE') ||
    buffer.readUInt32LE(4) !== buffer.length - 8
  ) {
    throw invalidWave();
  }

  let format;
  let samples;
  let chunks = 0;
  for (let offset = 12; offset < buffer.length;) {
    if (offset + 8 > buffer.length || ++chunks > 128) throw invalidWave();
    const length = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + length;
    const next = end + (length % 2);
    if (next > buffer.length) throw invalidWave();
    if (isTag(offset, 'fmt ')) {
      if (
        format ||
        (length !== 16 && (length !== 18 || buffer.readUInt16LE(start + 16) !== 0)) ||
        buffer.readUInt16LE(start) !== 1 ||
        buffer.readUInt16LE(start + 14) !== 16
      )
        throw invalidWave();
      const channels = buffer.readUInt16LE(start + 2);
      const rate = buffer.readUInt32LE(start + 4);
      const alignment = buffer.readUInt16LE(start + 12);
      if (
        (channels !== 1 && channels !== 2) ||
        alignment !== channels * 2 ||
        rate < 8000 ||
        rate > SAMPLE_RATE_MAX ||
        buffer.readUInt32LE(start + 8) !== rate * alignment
      )
        throw invalidWave();
      format = { channels, rate, alignment };
    } else if (isTag(offset, 'data')) {
      if (!format || samples || !length || length % format.alignment) throw invalidWave();
      samples = buffer.subarray(start, end);
    }
    offset = next;
  }
  if (!format || !samples) throw invalidWave();
  const { channels, rate, alignment } = format;
  const frames = samples.length / alignment;
  if (frames > rate * VOICE_MAX_SECONDS) throw new UploadValidationError('语音长度不能超过 60 秒');

  // 从已校验的 PCM 数据重建标准 WAV，不保留未知块和原始元数据。
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * alignment, 28);
  header.writeUInt16LE(alignment, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return {
    buffer: Buffer.concat([header, samples]),
    durationMs: Math.ceil((frames * 1000) / rate),
  };
}

async function decodeImage(buffer, format) {
  if (buffer.length > MAX_IMAGE_BYTES) throw new UploadValidationError('图片不能超过 5 MB', 413);
  try {
    const image = sharp(buffer, { limitInputPixels: 16_000_000, failOn: 'warning' });
    const metadata = await image.metadata();
    if (metadata.format !== format || (metadata.pages || 1) !== 1)
      throw new Error('图片格式不匹配');
    const output = await image
      .rotate()
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .toFormat(format)
      .toBuffer();
    if (output.length > MAX_IMAGE_BYTES) throw new Error('图片尺寸过大');
    return { buffer: output, durationMs: 0 };
  } catch {
    throw new UploadValidationError('图片无法读取或尺寸过大，请选择其他图片');
  }
}

async function validateDanmakuMedia(file, kind) {
  const type = declaredFormat(file);
  if (type.kind !== kind) throw new UploadValidationError('文件与弹幕类型不匹配');
  if (!Buffer.isBuffer(file.buffer) || !file.buffer.length)
    throw new UploadValidationError('请选择有效的弹幕文件');
  if (file.buffer.length > MAX_MEDIA_BYTES) throw new UploadValidationError('上传文件过大', 413);
  const media =
    kind === 'voice' ? decodeWave(file.buffer) : await decodeImage(file.buffer, type.format);
  return { ...media, mime: type.mime, extension: type.extension };
}

module.exports = { declaredFormat, validateDanmakuMedia, MAX_MEDIA_BYTES };
