import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { config } from './config';

const allowedExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

export class ImageStore {
  readonly directory = config.images.directory;

  readonly upload = multer({
    storage: multer.diskStorage({
      destination: (_request, _file, callback) => callback(null, this.directory),
      filename: (_request, file, callback) => {
        const extension = path.extname(file.originalname).toLowerCase();
        callback(null, `${randomUUID()}${allowedExtensions.has(extension) ? extension : '.bin'}`);
      }
    }),
    limits: { fileSize: config.images.maxUploadBytes, files: 1 },
    fileFilter: (_request, file, callback) => {
      if (!file.mimetype.startsWith('image/')) return callback(new Error('Only image uploads are accepted'));
      callback(null, true);
    }
  });

  async initialize(): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true });
  }
}
