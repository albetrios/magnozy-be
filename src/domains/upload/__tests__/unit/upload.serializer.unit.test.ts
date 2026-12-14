import { describe, it, expect } from 'vitest';
import { serializeUploadCreate, serializeUploadRead } from '@/domains/upload/upload.serializer.js';

describe('serializeUploadCreate', () => {
  it('maps presign response fields', () => {
    const expiresAt = new Date('2026-05-16T12:00:00.000Z');
    expect(
      serializeUploadCreate({
        id: 'abc123xyz',
        upload_url: 'https://s3.example.com/presigned',
        key: 'avatars/user/abc.png',
        expires_at: expiresAt,
        upload_method: 'PUT',
      }),
    ).toEqual({
      id: 'abc123xyz',
      upload_url: 'https://s3.example.com/presigned',
      key: 'avatars/user/abc.png',
      expires_at: expiresAt.toISOString(),
      upload_method: 'PUT',
    });
  });

  it('carries a PUT upload’s signed headers and a POST upload’s form fields', () => {
    const expiresAt = new Date('2026-05-16T12:00:00.000Z');
    const base = {
      id: 'abc123xyz',
      upload_url: 'https://s3.example.com/presigned',
      key: 'avatars/user/abc.png',
      expires_at: expiresAt,
    };
    expect(
      serializeUploadCreate({
        ...base,
        upload_method: 'PUT',
        headers: { 'content-type': 'image/png', 'x-amz-server-side-encryption': 'AES256' },
      }),
    ).toMatchObject({
      upload_method: 'PUT',
      headers: { 'content-type': 'image/png', 'x-amz-server-side-encryption': 'AES256' },
    });
    expect(
      serializeUploadCreate({ ...base, upload_method: 'POST', fields: { key: 'k' } }),
    ).toMatchObject({ upload_method: 'POST', fields: { key: 'k' } });
  });
});

describe('serializeUploadRead', () => {
  it('adds download_url to the detail, keeping every detail field', () => {
    const detail = {
      id: 'upl_k7x9m2pqr4w8n1v3a1b2c',
      file_name: 'draft-picture.png',
      mime_type: 'image/png',
      file_size: 2048,
      status: 'UPLOADED',
      storage_provider: 's3',
      organization_id: 'org_k7x9m2pqr4w8n1v3a1b2c',
      created_at: '2026-12-14T00:00:00.000Z',
      updated_at: '2026-12-14T00:00:00.000Z',
    };

    expect(serializeUploadRead({ detail, download_url: 'https://storage.example/signed' })).toEqual(
      { ...detail, download_url: 'https://storage.example/signed' },
    );
    expect(serializeUploadRead({ detail, download_url: null }).download_url).toBeNull();
  });
});
