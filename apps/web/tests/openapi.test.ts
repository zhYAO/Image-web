import { describe, expect, it } from 'vitest';

import { buildOpenApiDocument } from '@/server/openapi';

describe('OpenAPI document', () => {
  it('documents separate direct and apparel reference limits on the image endpoint', () => {
    const { components, paths } = buildOpenApiDocument();
    expect(paths['/api/image']?.post?.description).toContain('apparel-catalog');
    expect(components.schemas.ImageRequest).toMatchObject({ properties: { params: { anyOf: [
      { properties: { referenceIds: { maxItems: 4 } } },
      { required: expect.arrayContaining(['scene']), properties: { scene: { const: 'apparel-catalog' }, referenceIds: { maxItems: 10 } } },
    ] } } });
  });

  it('documents optional draft replay and read-only previews separately from recorded exports', () => {
    const { paths, components } = buildOpenApiDocument();
    expect(paths['/api/uploads']).toMatchObject({ post: { requestBody: { content: { 'multipart/form-data': { schema: {
      required: ['file', 'sessionId'], properties: { uploadGroupId: { type: 'string', format: 'uuid' } },
    } } } } } });
    expect(components.schemas).toMatchObject({
      CommerceDownload: { properties: { mode: { enum: ['single', 'zip', 'long', 'preview', 'proof'] } } },
    });
  });

  it('separates read-only trial eligibility and explicit paid retouch stages', () => {
    const {paths,components}=buildOpenApiDocument();
    expect(paths['/api/creative-tasks']?.post?.description).toContain('Styling 14');
    expect(paths['/api/creative-tasks']?.post?.description).toContain('Styling 15');
    expect(paths['/api/creative-tasks']?.post?.description).toContain('Styling 16');
    expect(paths['/api/creative-tasks/retouch']?.get?.operationId).toBe('readRetouchAccess');
    expect(components.schemas.CommerceSubmit).toMatchObject({
      properties:{retouch:{properties:{stage:{enum:['preview','accepted']}}}},
    });
    const submit = paths['/api/creative-tasks/{id}/submit']?.post?.description;
    expect(submit).toContain('retouch edition 8');
    expect(submit).toContain('retouch edition 9');
    expect(submit).toContain('retouch edition 10');
    expect(submit).toContain('flat and hanging');
    expect(submit).toContain('styling version 4');
    expect(submit).toContain('styling version 5');
    expect(submit).toContain('styling version 6');
    expect(submit).toContain('Earlier proof editions retain their original instructions');
    expect(components.schemas.RetouchAccess).toMatchObject({required:['enabled','submit']});
  });

  it('describes the purchased apparel canvas and scene version without accepting provider sizing from a client', () => {
    const {paths} = buildOpenApiDocument();
    const task = paths['/api/creative-tasks']?.post?.description;
    expect(task).toContain('Styling 12');
    expect(task).toContain('Styling 19');
    expect(task).toContain('Styling 20');
    expect(task).toContain('Styling 21');
    expect(task).toContain('Styling 22');
    expect(task).toContain('sceneLight 1');
    expect(task).toContain('sceneLight 2');
    expect(task).toContain('Styling 23');
    expect(task).toMatch(/footwearPose 1.*sideRest/);
    expect(paths['/api/creative-tasks/observe']?.post?.description).toContain('rimAboveColumn');
    expect(paths['/api/creative-tasks/observe']?.post?.description).toContain('X-ZImage-Rim-Observation');
    expect(paths['/api/creative-tasks/observe']?.post?.description).toContain('X-ZImage-Adjacent-Rooms');
    expect(task).toContain('complete to confirm both');
    expect(task).toContain('1056x1408');
    expect(task).toContain('v24, v25, v26, v27, v28, v29, v30, v31, v32 and v33 3:4 1K');
    expect(task).toContain('buttonRow');
    expect(task).toContain('A new garment retouch preview requires v33.');
    expect(task).not.toContain('preview requires v21.');
    expect(paths['/api/creative-tasks/{id}/download']?.post?.description).toContain('check expiry again');
    expect(paths['/api/creative-tasks/{id}/download']?.post?.description).toContain('X-ZImage-Delivery-Source');
  });

  it('publishes every Phase 1 application route with unique operation ids', () => {
    const document = buildOpenApiDocument();
    expect(Object.keys(document.paths)).toEqual(expect.arrayContaining([
      '/api/chat',
      '/api/generations/{id}/asset-url',
      '/api/health/providers',
      '/api/image',
      '/api/image/recreate',
      '/api/image/{id}',
      '/api/quotas',
      '/api/sessions',
      '/api/sessions/{id}',
      '/api/sessions/{id}/timeline',
      '/api/skills',
      '/api/uploads',
    ]));
    const operationIds = Object.values(document.paths).flatMap((path) =>
      Object.values(path).map((operation) => operation.operationId));
    expect(new Set(operationIds).size).toBe(operationIds.length);
    expect(document.security).toEqual([{ anonymousSession: [] }]);
  });
});
