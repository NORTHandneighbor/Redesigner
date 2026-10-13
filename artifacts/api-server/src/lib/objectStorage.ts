import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import { File, Storage } from '@google-cloud/storage';
import type { DurableDraftJobPage, StoredDurableDraftJob } from './durableDraftJobStore.js';

import {
  canAccessObject,
  getObjectAclPolicy,
  ObjectAclPolicy,
  ObjectPermission,
  setObjectAclPolicy,
} from './objectAcl';

const REPLIT_SIDECAR_ENDPOINT = 'http://127.0.0.1:1106';

export const objectStorageClient = new Storage({
  credentials: {
    audience: 'replit',
    subject_token_type: 'access_token',
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: 'external_account',
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: 'json',
        subject_token_field_name: 'access_token',
      },
    },
    universe_domain: 'googleapis.com',
  },
  projectId: '',
});

export class ObjectNotFoundError extends Error {
  constructor() {
    super('Object not found');
    this.name = 'ObjectNotFoundError';
    Object.setPrototypeOf(this, ObjectNotFoundError.prototype);
  }
}

export class ObjectStorageService {
  constructor() {}

  getPublicObjectSearchPaths(): Array<string> {
    const pathsStr = process.env.PUBLIC_OBJECT_SEARCH_PATHS || '';
    const paths = Array.from(
      new Set(
        pathsStr
          .split(',')
          .map((path) => path.trim())
          .filter((path) => path.length > 0),
      ),
    );
    if (paths.length === 0) {
      throw new Error(
        "PUBLIC_OBJECT_SEARCH_PATHS not set. Create a bucket in 'Object Storage' " +
          'tool and set PUBLIC_OBJECT_SEARCH_PATHS env var (comma-separated paths).',
      );
    }
    return paths;
  }

  getPrivateObjectDir(): string {
    const dir = process.env.PRIVATE_OBJECT_DIR || '';
    if (!dir) {
      throw new Error(
        "PRIVATE_OBJECT_DIR not set. Create a bucket in 'Object Storage' " +
          'tool and set PRIVATE_OBJECT_DIR env var.',
      );
    }
    return dir;
  }

  async searchPublicObject(filePath: string): Promise<File | null> {
    for (const searchPath of this.getPublicObjectSearchPaths()) {
      const fullPath = `${searchPath}/${filePath}`;

      const { bucketName, objectName } = parseObjectPath(fullPath);
      const bucket = objectStorageClient.bucket(bucketName);
      const file = bucket.file(objectName);

      const [exists] = await file.exists();
      if (exists) {
        return file;
      }
    }

    return null;
  }

  async downloadObject(
    file: File,
    cacheTtlSec: number = 3600,
  ): Promise<Response> {
    const [metadata] = await file.getMetadata();
    const aclPolicy = await getObjectAclPolicy(file);
    const isPublic = aclPolicy?.visibility === 'public';

    const nodeStream = file.createReadStream();
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;

    const headers: Record<string, string> = {
      'Content-Type':
        (metadata.contentType as string) || 'application/octet-stream',
      'Cache-Control': `${isPublic ? 'public' : 'private'}, max-age=${cacheTtlSec}`,
    };
    if (metadata.size) {
      headers['Content-Length'] = String(metadata.size);
    }

    return new Response(webStream, { headers });
  }

  async getObjectEntityUploadURL(): Promise<string> {
    const privateObjectDir = this.getPrivateObjectDir();
    if (!privateObjectDir) {
      throw new Error(
        "PRIVATE_OBJECT_DIR not set. Create a bucket in 'Object Storage' " +
          'tool and set PRIVATE_OBJECT_DIR env var.',
      );
    }

    const objectId = randomUUID();
    const fullPath = `${privateObjectDir}/uploads/${objectId}`;

    const { bucketName, objectName } = parseObjectPath(fullPath);

    return signObjectURL({
      bucketName,
      objectName,
      method: 'PUT',
      ttlSec: 900,
    });
  }

  async getObjectEntityFile(objectPath: string): Promise<File> {
    if (!objectPath.startsWith('/objects/')) {
      throw new ObjectNotFoundError();
    }

    const parts = objectPath.slice(1).split('/');
    if (parts.length < 2) {
      throw new ObjectNotFoundError();
    }

    const entityId = parts.slice(1).join('/');
    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith('/')) {
      entityDir = `${entityDir}/`;
    }
    const objectEntityPath = `${entityDir}${entityId}`;
    const { bucketName, objectName } = parseObjectPath(objectEntityPath);
    const bucket = objectStorageClient.bucket(bucketName);
    const objectFile = bucket.file(objectName);
    const [exists] = await objectFile.exists();
    if (!exists) {
      throw new ObjectNotFoundError();
    }
    return objectFile;
  }

  normalizeObjectEntityPath(rawPath: string): string {
    if (!rawPath.startsWith('https://storage.googleapis.com/')) {
      return rawPath;
    }

    const url = new URL(rawPath);
    const rawObjectPath = url.pathname;

    let objectEntityDir = this.getPrivateObjectDir();
    if (!objectEntityDir.endsWith('/')) {
      objectEntityDir = `${objectEntityDir}/`;
    }

    if (!rawObjectPath.startsWith(objectEntityDir)) {
      return rawObjectPath;
    }

    const entityId = rawObjectPath.slice(objectEntityDir.length);
    return `/objects/${entityId}`;
  }

  async trySetObjectEntityAclPolicy(
    rawPath: string,
    aclPolicy: ObjectAclPolicy,
  ): Promise<string> {
    const normalizedPath = this.normalizeObjectEntityPath(rawPath);
    if (!normalizedPath.startsWith('/')) {
      return normalizedPath;
    }

    const objectFile = await this.getObjectEntityFile(normalizedPath);
    await setObjectAclPolicy(objectFile, aclPolicy);
    return normalizedPath;
  }

  /**
   * Upload a raw buffer to object storage and return the normalized /objects/… path.
   * The object is placed under the private dir, same as presigned-URL uploads.
   */
  async uploadBuffer(
    buffer: Buffer,
    contentType: string,
    objectId: string = randomUUID(),
  ): Promise<string> {
    const privateObjectDir = this.getPrivateObjectDir();
    const fullPath = `${privateObjectDir.replace(/\/$/, '')}/uploads/${objectId}`;
    const { bucketName, objectName } = parseObjectPath(fullPath);
    const bucket = objectStorageClient.bucket(bucketName);
    const file = bucket.file(objectName);
    await file.save(buffer, { contentType, resumable: false });
    return `/objects/uploads/${objectId}`;
  }

  /** Draft evidence has its own retained namespace, outside guest-upload cleanup. */
  async writeDraftEvidence(id: string, name: string, bytes: Buffer, contentType: string, exclusive = true): Promise<void> {
    if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[a-z0-9.-]+$/i.test(name)) throw new Error("Invalid draft evidence identity");
    const fullPath = `${this.getPrivateObjectDir().replace(/\/$/, '')}/drafts/${id}/${name}`;
    const { bucketName, objectName } = parseObjectPath(fullPath);
    await objectStorageClient.bucket(bucketName).file(objectName).save(bytes, {
      contentType, resumable: false, validation: "crc32c",
      ...(exclusive ? { preconditionOpts: { ifGenerationMatch: 0 } } : {}),
    });
  }
  /** Dormant Phase 1 journal storage, separate from all existing drafts/uploads. */
  private durableDraftJobLocation(id?: string): { bucketName: string; prefix: string; objectName: string } {
    if (id !== undefined && !/^[0-9a-f]{64}$/.test(id)) throw new Error("Invalid durable draft journal ID");
    const { bucketName, objectName } = parseObjectPath(
      `${this.getPrivateObjectDir().replace(/\/$/, '')}/durable-draft-jobs/v1/`,
    );
    const prefix = `${objectName.replace(/\/$/, '')}/`;
    return { bucketName, prefix, objectName: id === undefined ? prefix : `${prefix}${id}.json` };
  }

  async readDurableDraftJob(id: string): Promise<StoredDurableDraftJob | null> {
    const { bucketName, objectName } = this.durableDraftJobLocation(id);
    const bucket = objectStorageClient.bucket(bucketName);
    let generation: string;
    try {
      const [metadata] = await bucket.file(objectName).getMetadata();
      if (!metadata.generation || !/^[1-9][0-9]*$/.test(String(metadata.generation)))
        throw new Error("Durable draft journal has no generation");
      generation = String(metadata.generation);
    } catch (error) {
      if (Number((error as { code?: unknown }).code) === 404) return null;
      throw error;
    }
    try {
      // Pin the download to that exact generation. Never pair old bytes with a new CAS token.
      const [bytes] = await bucket.file(objectName, { generation }).download({ validation: "crc32c" });
      return { bytes, generation };
    } catch (error) {
      if (Number((error as { code?: unknown }).code) === 404) {
        throw Object.assign(new Error("Journal changed during generation-pinned read"), { code: 412 });
      }
      throw error;
    }
  }

  async writeDurableDraftJob(id: string, bytes: Buffer, expectedGeneration: string): Promise<void> {
    const { bucketName, objectName } = this.durableDraftJobLocation(id);
    if (!/^(?:0|[1-9][0-9]*)$/.test(expectedGeneration)) throw new Error("Invalid journal generation");
    if (bytes.length > 32_768) throw new Error("Journal exceeds metadata budget");
    await objectStorageClient.bucket(bucketName).file(objectName).save(bytes, {
      contentType: "application/json", resumable: false, validation: "crc32c",
      preconditionOpts: { ifGenerationMatch: expectedGeneration },
    });
  }

  async listDurableDraftJobIds(pageToken?: string, pageSize = 100): Promise<DurableDraftJobPage> {
    if (!Number.isSafeInteger(pageSize) || pageSize <= 0 || pageSize > 100) throw new Error("Invalid journal page size");
    const { bucketName, prefix } = this.durableDraftJobLocation();
    const [files, next] = await objectStorageClient.bucket(bucketName).getFiles({
      prefix, autoPaginate: false, maxResults: pageSize, ...(pageToken ? { pageToken } : {}),
    });
    const ids = files.filter(file => file.name.startsWith(prefix)).map(file => file.name.slice(prefix.length))
      .filter(name => /^[0-9a-f]{64}\.json$/.test(name)).map(name => name.slice(0, -5));
    return { ids, ...(next?.pageToken ? { nextPageToken: next.pageToken } : {}) };
  }
  /** Optimistic journal commit prevents cross-process review/history overwrites. */
  async writeDraftReview(id: string, expectedVersion: number, bytes: Buffer): Promise<void> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid draft identity");
    const fullPath = `${this.getPrivateObjectDir().replace(/\/$/, '')}/drafts/${id}/review-state.json`;
    const { bucketName, objectName } = parseObjectPath(fullPath);
    const file = objectStorageClient.bucket(bucketName).file(objectName);
    let generation: string | number = 0;
    try {
      const [metadata] = await file.getMetadata();
      generation = metadata.generation!;
      const [current] = await file.download();
      if (JSON.parse(current.toString()).version !== expectedVersion)
        throw new Error("Review changed; reload before saving");
    } catch (e) {
      if ((e as { code?: number }).code !== 404) throw e;
      if (expectedVersion !== 0) throw new Error("Review history is missing; nothing was overwritten");
    }
    await file.save(bytes, { contentType: "application/json", resumable: false, validation: "crc32c",
      preconditionOpts: { ifGenerationMatch: generation } });
  }

  /** Catalog files are product-scoped and are never anonymous guest uploads. */
  async uploadCustomerFindBuffer(buffer: Buffer, findId: string): Promise<string> {
    if (!/^[0-9a-f-]{36}$/i.test(findId)) throw new Error("Invalid Customer Find identity");
    const objectName = `customer-finds/${findId}/${randomUUID()}.png`;
    const fullPath = `${this.getPrivateObjectDir().replace(/\/$/, "")}/${objectName}`;
    const parsed = parseObjectPath(fullPath);
    await objectStorageClient.bucket(parsed.bucketName).file(parsed.objectName).save(buffer, {
      contentType: "image/png", resumable: false, validation: "crc32c",
      preconditionOpts: { ifGenerationMatch: 0 },
    });
    return `/objects/${objectName}`;
  }

  async uploadCatalogBuffer(
    buffer: Buffer, contentType: string, productId: string, imageId: string = randomUUID(),
  ): Promise<string> {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuid.test(productId) || !uuid.test(imageId)) throw new Error("Invalid catalog image identity");
    const fullPath = `${this.getPrivateObjectDir().replace(/\/$/, '')}/catalog/${productId}/${imageId}`;
    const { bucketName, objectName } = parseObjectPath(fullPath);
    await objectStorageClient.bucket(bucketName).file(objectName).save(buffer, {
      contentType, resumable: false, validation: "crc32c",
      preconditionOpts: { ifGenerationMatch: 0 },
    });
    return `/objects/catalog/${productId}/${imageId}`;
  }

  /** Restore an original at its recorded key; never overwrite a live object. */
  async restoreOriginalBuffer(buffer: Buffer, contentType: string, storageKey: string): Promise<void> {
    if (!/^\/objects\/(?:uploads\/[0-9a-f-]{36}|catalog\/[0-9a-f-]{36}\/[0-9a-f-]{36})$/i.test(storageKey)) {
      throw new Error("Invalid original storage key");
    }
    const fullPath = `${this.getPrivateObjectDir().replace(/\/$/, '')}/${storageKey.slice('/objects/'.length)}`;
    const { bucketName, objectName } = parseObjectPath(fullPath);
    await objectStorageClient.bucket(bucketName).file(objectName).save(buffer, {
      contentType, resumable: false, validation: "crc32c",
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  }

  /**
   * Return a short-lived signed GET URL for an object that lives under the
   * private object dir (path must start with /objects/).
   */
  async getSignedDownloadUrl(objectPath: string, ttlSec = 900): Promise<string> {
    const objectFile = await this.getObjectEntityFile(objectPath);
    const { bucketName, objectName } = parseObjectPath(
      objectFile.cloudStorageURI.toString().replace('gs:/', ''),
    );
    const request = {
      bucket_name: bucketName,
      object_name: objectName,
      method: 'GET' as const,
      expires_at: new Date(Date.now() + ttlSec * 1000).toISOString(),
    };
    const response = await fetch(
      `${REPLIT_SIDECAR_ENDPOINT}/object-storage/signed-object-url`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!response.ok) {
      throw new Error(`Failed to sign download URL: ${response.status}`);
    }
    const { signed_url } = await response.json() as { signed_url: string };
    return signed_url;
  }

  /**
   * List every object under the private dir's uploads/ prefix (where both
   * anonymous guest uploads and generated outputs are stored), with its
   * normalized /objects/... storage key and creation time.
   */
  async listUploadObjects(): Promise<
    Array<{ storageKey: string; createdAt: Date; file: File }>
  > {
    const privateObjectDir = this.getPrivateObjectDir().replace(/\/$/, '');
    const { bucketName, objectName } = parseObjectPath(
      `${privateObjectDir}/uploads/`,
    );
    const [files] = await objectStorageClient
      .bucket(bucketName)
      .getFiles({ prefix: objectName });

    return files.map((file) => {
      const entityId = file.name.slice(objectName.length);
      return {
        storageKey: `/objects/uploads/${entityId}`,
        createdAt: new Date(file.metadata.timeCreated ?? Date.now()),
        file,
      };
    });
  }

  async deleteObjectEntity(rawPath: string): Promise<void> {
    const normalizedPath = this.normalizeObjectEntityPath(rawPath);
    if (!normalizedPath.startsWith('/')) {
      throw new ObjectNotFoundError();
    }

    const objectFile = await this.getObjectEntityFile(normalizedPath);
    await objectFile.delete();
  }

  async canAccessObjectEntity({
    userId,
    objectFile,
    requestedPermission,
  }: {
    userId?: string;
    objectFile: File;
    requestedPermission?: ObjectPermission;
  }): Promise<boolean> {
    return canAccessObject({
      userId,
      objectFile,
      requestedPermission: requestedPermission ?? ObjectPermission.READ,
    });
  }
}

function parseObjectPath(path: string): {
  bucketName: string;
  objectName: string;
} {
  if (!path.startsWith('/')) {
    path = `/${path}`;
  }
  const pathParts = path.split('/');
  if (pathParts.length < 3) {
    throw new Error('Invalid path: must contain at least a bucket name');
  }

  const bucketName = pathParts[1];
  const objectName = pathParts.slice(2).join('/');

  return {
    bucketName,
    objectName,
  };
}

async function signObjectURL({
  bucketName,
  objectName,
  method,
  ttlSec,
}: {
  bucketName: string;
  objectName: string;
  method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
  ttlSec: number;
}): Promise<string> {
  const request = {
    bucket_name: bucketName,
    object_name: objectName,
    method,
    expires_at: new Date(Date.now() + ttlSec * 1000).toISOString(),
  };
  const response = await fetch(
    `${REPLIT_SIDECAR_ENDPOINT}/object-storage/signed-object-url`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!response.ok) {
    throw new Error(
      `Failed to sign object URL, errorcode: ${response.status}, ` +
        `make sure you're running on Replit`,
    );
  }

  const { signed_url: signedURL } = await response.json() as { signed_url: string };
  return signedURL;
}
