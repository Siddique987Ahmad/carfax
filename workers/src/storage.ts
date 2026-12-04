import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { WorkerConfig } from './config';

type S3Config = Pick<
  WorkerConfig,
  'S3_ENDPOINT' | 'S3_REGION' | 'S3_ACCESS_KEY_ID' | 'S3_SECRET_ACCESS_KEY' | 'S3_FORCE_PATH_STYLE'
>;

/** One private bucket, from the workers' side. */
export class BucketStorage {
  private readonly s3: S3Client;

  constructor(
    config: S3Config,
    readonly bucket: string,
  ) {
    this.s3 = new S3Client({
      endpoint: config.S3_ENDPOINT,
      region: config.S3_REGION,
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: config.S3_ACCESS_KEY_ID,
        secretAccessKey: config.S3_SECRET_ACCESS_KEY,
      },
      // As in the API (setup/03): no checksums the S3-compatible stores may reject.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async get(key: string): Promise<Buffer> {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  }

  async put(key: string, body: Buffer, contentType = 'image/jpeg'): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  /** Every object under a prefix, a page (up to 1,000) at a time. */
  async *list(prefix: string): AsyncGenerator<{ key: string; lastModified: Date }[]> {
    let token: string | undefined;
    do {
      const page = await this.s3.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      yield (page.Contents ?? []).map((o) => ({ key: o.Key!, lastModified: o.LastModified! }));
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }

  /** Deletes objects, 1,000 per request. Throws if storage refused any of them. */
  async deleteMany(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += 1000) {
      const res = await this.s3.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
        }),
      );
      if (res.Errors?.length)
        throw new Error(`storage refused to delete ${res.Errors.length} object(s)`);
    }
  }

  destroy() {
    this.s3.destroy();
  }
}

/** The private photo bucket (workers/03): read originals, write versions. */
export class PhotoStorage extends BucketStorage {
  constructor(config: S3Config & Pick<WorkerConfig, 'S3_BUCKET_PHOTOS'>) {
    super(config, config.S3_BUCKET_PHOTOS);
  }
}

/** The private reports bucket (workers/07): report PDFs, served by short-lived signed URLs. */
export class ReportStorage extends BucketStorage {
  constructor(config: S3Config & Pick<WorkerConfig, 'S3_BUCKET_REPORTS'>) {
    super(config, config.S3_BUCKET_REPORTS);
  }
}
