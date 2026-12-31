import { isCountedProjectDownload } from './utils/download-accounting';
import { fromHono } from 'chanfana';
import { Hono } from 'hono';
import { DurableObject } from 'cloudflare:workers';
import workshopConfig from '../../config/workshop.json';
import uploadCheckerBase64 from './generated/upload-checker.txt';
import uploadCheckerRevision from './generated/upload-checker-revision.json';
import reviewCheckerBase64 from './generated/review-checker.txt';
import reviewCheckerRevision from './generated/review-checker-revision.json';
import checkerNotices from '../../util/ejs-checker-v2.NOTICES.txt';

const uploadCheckerSource = new TextDecoder().decode(Uint8Array.from(atob(uploadCheckerBase64), char => char.charCodeAt(0)));
const reviewCheckerSource = new TextDecoder().decode(Uint8Array.from(atob(reviewCheckerBase64), char => char.charCodeAt(0)));

// 类型定义
import type { Env } from './env';

// 工具函数
import { projectDb } from './utils/db';
import { generateProjectRankingDay } from './utils/project-daily-rankings';
import { generatePeriodPopularitySnapshots } from './utils/project-period-popularity';
import { jwt } from './utils/jwt';

// 页面
import { homePage, homeScriptPage, retiredPage } from './pages/home';

// 认证端点
import { AuthCallback, AuthLocalPreview, AuthLogin, AuthLogout, AuthMe, AuthPoll } from './endpoints/auth';

// 项目端点
import {
  MyProjects,
  MySubscriptions,
  ProjectBatchFetch,
  ProjectVersionCheck,
  ProjectCoverPresentationUpdate,
  ProjectCoverUpload,
  ProjectCreate,
  ProjectDelete,
  ProjectDailyRandomDraw,
  ProjectDailyRandomDrawState,
  ProjectEntryRemove,
  ProjectFetch,
  ProjectInstallInfo,
  ProjectLikeToggle,
  ProjectList,
  ProjectRatingSet,
  ProjectRepairResolve,
  ProjectRegexUpload,
  ProjectSubscribeSet,
  ProjectSubscribeToggle,
  ProjectUpdate,
  ProjectUpload,
  ProjectUploadPreflight,
  ProjectVisibilityUpdate,
} from './endpoints/projects';

// 管理员端点
import {
  AdminActionLogList,
  AdminList,
  AdminPendingCleanup,
  AdminPendingList,
  AdminPublicCountsRecount,
  AdminProjectList,
  AdminReview,
  AdminReviewDetail,
  AdminSetAdmin,
} from './endpoints/admin';

import { AdminDiscoverBannerUpdate, AdminDiscoverBannerUpload, DiscoverBannerGet } from './endpoints/site-settings';
import {
  AdminDevTeamRecommendationDelete,
  AdminDevTeamRecommendationSet,
  DevTeamRecommendationList,
} from './endpoints/recommendations';
import {
  AdminCharacterReferenceCreate,
  AdminCharacterReferenceVersionCreate,
  CharacterReferenceList,
  CharacterReferenceVersionItems,
  ProjectCompatibilityUpdate,
} from './endpoints/character-references';

// Start a Hono app
const WORKSHOP_STAGING_HOSTS = new Set(
  [workshopConfig.endpoints.staging, ...(workshopConfig.endpoints.stagingAliases || [])]
    .map(value => new URL(value).hostname.toLowerCase()),
);

const app = new Hono<{ Bindings: Env }>();

export const D1_QUOTA_EXCEEDED_CODE = 'D1_DAILY_QUOTA_EXCEEDED';

export function nextQuotaResetIso(nowMs = Date.now()): string {
  const now = new Date(nowMs);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)).toISOString();
}

export function buildQuotaFriendlyMessage(nowMs = Date.now()): string {
  const resetMs = Date.parse(nextQuotaResetIso(nowMs));
  const remainMinutes = Math.max(1, Math.ceil((resetMs - nowMs) / 60000));
  const hours = Math.floor(remainMinutes / 60);
  const mins = remainMinutes % 60;
  const eta = hours > 0 ? `${hours} 小时 ${mins} 分钟` : `${mins} 分钟`;
  return `今日工坊访问量较大，云端数据库额度已用完，预计 ${eta} 后（北京时间 08:00）自动刷新～（本地已安装的 DLC 与世界书不受影响，仍可正常管理）`;
}

export function sanitizeQuotaDebugDetail(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  return raw.replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 240);
}

export function isD1QuotaExceededError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '');
  return /D1_ERROR.*(?:exceeded|daily row|free tier|quota|limit)|daily row (?:read|write) limit/i.test(message);
}

app.onError((error, c) => {
  console.error('Unhandled worker error:', error);
  if (isD1QuotaExceededError(error)) {
    return c.json(
      {
        code: D1_QUOTA_EXCEEDED_CODE,
        resetAt: nextQuotaResetIso(),
        error: buildQuotaFriendlyMessage(),
        detail: sanitizeQuotaDebugDetail(error),
      },
      503,
      {
        'Cache-Control': 'private, no-store',
        'Retry-After': '300',
      },
    );
  }
  const rawMessage = error instanceof Error ? error.message : 'Internal server error';
  const isD1 = /^D1_ERROR:/i.test(rawMessage);
  return c.json(
    {
      error: isD1 ? '云端数据库暂时繁忙，请稍后再试' : rawMessage,
      ...(isD1 ? { detail: sanitizeQuotaDebugDetail(error) } : {}),
    },
    500,
    {
      'Cache-Control': 'private, no-store',
    },
  );
});

// ============ CORS 中间件 =============
app.use('*', async (c, next) => {
  const isOAuthCallbackRequest = c.req.path === '/api/auth/callback';
  const requestHostname = new URL(c.req.url).hostname.toLowerCase();
  const previewHostOctets = requestHostname.split('.').map(part => Number(part));
  const isPrivateLanHost = previewHostOctets.length === 4
    && previewHostOctets.every(part => Number.isInteger(part) && part >= 0 && part <= 255)
    && (previewHostOctets[0] === 10
      || (previewHostOctets[0] === 172 && previewHostOctets[1] >= 16 && previewHostOctets[1] <= 31)
      || (previewHostOctets[0] === 192 && previewHostOctets[1] === 168));
  const isLocalDiscoverPreview = requestHostname === '127.0.0.1'
    || requestHostname === 'localhost'
    || requestHostname.endsWith('.trycloudflare.com')
    || isPrivateLanHost;
  let previewImageOrigin = '';
  if (isLocalDiscoverPreview && c.env.LOCAL_PREVIEW_FILE_BASE) {
    try {
      previewImageOrigin = new URL(c.env.LOCAL_PREVIEW_FILE_BASE).origin;
    } catch {
      previewImageOrigin = '';
    }
  }
  const previewImageSource = previewImageOrigin ? ` ${previewImageOrigin}` : '';

  const applyCorsHeaders = (headers: Headers) => {
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'same-origin');

    if (!isOAuthCallbackRequest) {
      headers.set(
        'Content-Security-Policy',
        `default-src 'self'; style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; script-src 'self'; img-src 'self' https://cdn.discordapp.com https://wsrv.nl${previewImageSource} data: blob:; font-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; connect-src 'self' https://discord.com;`,
      );
    }
  };

  applyCorsHeaders(c.res.headers);

  // 处理预检请求
  if (c.req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: new Headers(c.res.headers),
    });
  }

  await next();

  applyCorsHeaders(c.res.headers);

  if (c.req.method === 'GET') {
    const hasAuthorization = Boolean(c.req.header('authorization'));
    if (c.req.path === '/api/projects') {
      c.res.headers.append('Vary', 'Authorization');
      // The worker's revision-keyed Cache API entry is the only shared list cache.
      // Browser/CDN caching by raw query URL could serve hidden projects after a revision change.
      c.res.headers.set('Cache-Control', 'private, no-store');
    } else if (/^\/api\/projects\/[^/]+$/.test(c.req.path)) {
      c.res.headers.append('Vary', 'Authorization');
      c.res.headers.set(
        'Cache-Control',
        hasAuthorization ? 'private, no-store' : 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
      );
    } else if (c.req.path === '/api/devteam-recommendations') {
      c.res.headers.append('Vary', 'Authorization');
      c.res.headers.set('Cache-Control', 'private, no-store');
    } else if (c.req.path === '/api/site/discover-banner') {
      c.res.headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
    } else if (c.req.path === '/assets/home.js') {
      c.res.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    }
  }
});



// Setup OpenAPI registry
const openapi = fromHono(app, {
  docs_url: '/docs',
});

// ============ 主页路由 ============
app.get('/assets/home.js', c => {
  return new Response(homeScriptPage(), {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
});

app.get('/assets/upload-checker.js', c => new Response(uploadCheckerSource, {
  headers: {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': c.req.query('v') === uploadCheckerRevision.revision ? 'public, max-age=31536000, immutable' : 'no-store',
  },
}));
app.get('/assets/review-checker.js', c => new Response(reviewCheckerSource, {
  headers: {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': c.req.query('v') === reviewCheckerRevision.revision ? 'public, max-age=31536000, immutable' : 'no-store',
  },
}));
app.get('/assets/upload-checker-notices.txt', () => new Response(checkerNotices, {
  headers: { 'Content-Type': 'text/plain; charset=utf-8' },
}));

// 主页只返回静态壳；登录态、项目列表和审核状态由前端 API 按需加载。
app.get('/', c => {
  return new Response(homePage(), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
});

// ============ 认证接口 ============
openapi.get('/api/auth/login', AuthLogin);
openapi.post('/api/auth/local-preview', AuthLocalPreview);
openapi.get('/api/auth/callback', AuthCallback);
openapi.get('/api/auth/poll', AuthPoll);
openapi.get('/api/auth/me', AuthMe);
openapi.post('/api/auth/logout', AuthLogout);

// ============ 项目接口 (公开) ============
openapi.get('/api/projects', ProjectList);
openapi.post('/api/projects/batch', ProjectBatchFetch);
openapi.post('/api/projects/version-check', ProjectVersionCheck);
openapi.post('/api/projects/repair-resolve', ProjectRepairResolve);
openapi.get('/api/projects/:projectId/install-info', ProjectInstallInfo);
openapi.get('/api/projects/:projectId', ProjectFetch);
openapi.get('/api/site/discover-banner', DiscoverBannerGet);
openapi.get('/api/devteam-recommendations', DevTeamRecommendationList);
openapi.get('/api/character-references', CharacterReferenceList);
openapi.get('/api/character-references/versions/:versionId/items', CharacterReferenceVersionItems);

// ============ 项目接口 (需要登录) ============
openapi.get('/api/projects/random-draw/state', ProjectDailyRandomDrawState);
openapi.post('/api/projects/random-draw', ProjectDailyRandomDraw);
openapi.get('/api/my/projects', MyProjects);
openapi.get('/api/my/subscriptions', MySubscriptions);
openapi.post('/api/projects', ProjectCreate);
openapi.put('/api/projects/:projectId', ProjectUpdate);
openapi.put('/api/projects/:projectId/compatibility', ProjectCompatibilityUpdate);
openapi.put('/api/projects/:projectId/visibility', ProjectVisibilityUpdate);
openapi.delete('/api/projects/:projectId', ProjectDelete);
openapi.post('/api/projects/:projectId/entries/remove', ProjectEntryRemove);
openapi.post('/api/projects/:projectId/like', ProjectLikeToggle);
openapi.put('/api/projects/:projectId/rating', ProjectRatingSet);
openapi.post('/api/projects/:projectId/subscribe', ProjectSubscribeToggle);
openapi.put('/api/projects/:projectId/subscribe', ProjectSubscribeSet);

// ============ 项目文件上传 ============
openapi.post('/api/projects/preflight/:kind', ProjectUploadPreflight);
openapi.post('/api/projects/:projectId/upload', ProjectUpload);
openapi.post('/api/projects/:projectId/upload-cover', ProjectCoverUpload);
openapi.put('/api/projects/:projectId/cover-presentation', ProjectCoverPresentationUpdate);
openapi.post('/api/projects/:projectId/upload-regex', ProjectRegexUpload);

// ============ 编辑精选 (管理员维护) ============
openapi.put('/api/admin/devteam-recommendations/:projectId', AdminDevTeamRecommendationSet);
openapi.delete('/api/admin/devteam-recommendations/:projectId', AdminDevTeamRecommendationDelete);

// ============ 项目文件下载 (代理) ============
// 通过 worker 代理下载，解决 CORS 问题
app.get('/api/files/*', async c => {
  const key = c.req.path.replace('/api/files/', '');

  try {
    let isPrivateProjectFile = false;
    const projectMatch = key.match(/^projects\/([^/]+)\//);
    if (projectMatch) {
      const projectId = projectMatch[1];
      const payload = await jwt.extractFromHeader(c, c.req.header('authorization'));
      const project = await c.env.DB.prepare('SELECT author_id, status FROM projects WHERE id = ?')
        .bind(projectId)
        .first<{ author_id: string; status: string }>();

      if (!project) {
        return c.json({ error: 'File not found' }, 404);
      }
      isPrivateProjectFile = project.status !== 'approved';

      const canView =
        project.status === 'approved' || (payload && (payload.isAdmin || payload.userId === project.author_id));
      if (!canView) {
        return c.json({ error: 'File not found' }, 404);
      }
    }

    const object = await c.env.R2_BUCKET.get(key);

    if (!object) {
      return c.json({ error: 'File not found' }, 404);
    }

    const countedProjectFile = Boolean(projectMatch && isCountedProjectDownload(key, projectMatch[1]));
    if (countedProjectFile) await projectDb.incrementDownloads(c, projectMatch[1]);

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('Content-Length', object.size.toString());
    headers.set(
      'Cache-Control',
      // Counted project JSON must traverse the Worker; edge cache hits must not skip counting.
      countedProjectFile || isPrivateProjectFile
        ? 'private, no-store'
        : 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
    );

    return new Response(object.body, {
      headers,
    });
  } catch (error) {
    console.error('Error downloading file:', error);
    if (isD1QuotaExceededError(error)) {
      return c.json(
        {
          code: D1_QUOTA_EXCEEDED_CODE,
          resetAt: nextQuotaResetIso(),
          error: buildQuotaFriendlyMessage(),
          detail: sanitizeQuotaDebugDetail(error),
        },
        503,
        { 'Cache-Control': 'private, no-store', 'Retry-After': '300' },
      );
    }
    return c.json({ error: '文件服务暂时繁忙，请稍后再试' }, 500, { 'Cache-Control': 'private, no-store' });
  }
});

// ============ 管理员接口 ============
openapi.get('/api/admin/logs', AdminActionLogList);
openapi.get('/api/admin/pending', AdminPendingList);
openapi.post('/api/admin/pending/cleanup', AdminPendingCleanup);
openapi.post('/api/admin/projects/recount', AdminPublicCountsRecount);
openapi.get('/api/admin/review/:projectId', AdminReviewDetail);
openapi.post('/api/admin/review/:projectId', AdminReview);
openapi.get('/api/admin/projects', AdminProjectList);
openapi.get('/api/admin/list', AdminList);
openapi.post('/api/admin/set-admin', AdminSetAdmin);
openapi.post('/api/admin/character-references', AdminCharacterReferenceCreate);
openapi.post('/api/admin/character-references/:referenceId/versions', AdminCharacterReferenceVersionCreate);
openapi.put('/api/admin/discover-banner', AdminDiscoverBannerUpdate);
openapi.post('/api/admin/discover-banner/upload', AdminDiscoverBannerUpload);

// Staging-only QA hook for #38. Production hosts always return 404.
app.post('/api/internal/staging/rankings/rebuild', async c => {
  const hostname = new URL(c.req.url).hostname.toLowerCase();
  const isStagingHost = WORKSHOP_STAGING_HOSTS.has(hostname);

  const qaHeader = c.req.header('x-workshop-staging-qa');
  if (!isStagingHost || qaHeader !== 'rebuild-daily-ranking') {
    return c.json({ error: 'Not found' }, 404);
  }

  const rankingDay = await generateProjectRankingDay(c);
  return c.json({ success: true, rankingDay });
});

// You may also register routes for non OpenAPI directly on Hono
// app.get('/test', (c) => c.text('Hono!'))

// Keep large bodies, JSON parsing, previews, and the entire authoritative check
// in the object. Returning its response stream avoids spending the gateway's
// 10 ms CPU budget decoding or serializing the content a second time.
function contentServiceKey(request: Request): string | null {
  const path = new URL(request.url).pathname;
  if (request.method === 'POST' && /^\/api\/projects\/preflight\/(worldbook|regex)$/.test(path)) return 'preflight:' + crypto.randomUUID();
  const review = path.match(/^\/api\/admin\/review\/([^/]+)$/);
  if (review && ['GET', 'HEAD', 'POST'].includes(request.method)) return 'project:' + review[1];
  const upload = path.match(/^\/api\/projects\/([^/]+)\/(upload|upload-regex|entries\/remove)$/);
  if (upload && request.method === 'POST') return 'project:' + upload[1];
  const detail = path.match(/^\/api\/projects\/([^/]+)$/);
  if (detail && ['GET', 'HEAD'].includes(request.method)) return 'project:' + detail[1];
  return null;
}

export class CodeCheckService extends DurableObject<Env> {
  async fetch(request: Request) {
    // The same endpoint handlers still enforce authentication, permissions,
    // revision checks and R2 publication. No client check result is trusted.
    const response = await app.fetch(request, this.env);
    // Early 401/413 responses must finish the forwarded request stream before
    // sending a body-bearing response (workerd issue #918). Discard chunks;
    // do not buffer an oversized or unauthorized body in memory.
    if (request.body && !request.bodyUsed) await request.body.pipeTo(new WritableStream());
    return response;
  }
}

// 北京时间 1 月 1 日至 7 日为过渡期。入口统一判断，覆盖直接转发给 Durable Object 的请求。
const LEGACY_END = Date.parse('2027-01-08T00:00:00+08:00');

const worker: ExportedHandler<Env> = {
  fetch(request, env, ctx) {
    if (Date.now() >= LEGACY_END) {
      const headers = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
      if (['GET', 'HEAD'].includes(request.method) && new URL(request.url).pathname === '/') {
        const nonce = crypto.randomUUID();
        return new Response(request.method === 'HEAD' ? null : retiredPage(nonce), {
          headers: {
            ...headers,
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'`,
          },
        });
      }
      return Response.json({ error: '旧工坊已停止服务，请打开首页查看换站说明。' }, { status: 410, headers });
    }
    const key = contentServiceKey(request);
    if (key) return env.CODE_CHECK_SERVICE.getByName(key).fetch(request);
    return app.fetch(request, env, ctx);
  },
  async scheduled(_controller, env) {
    if (Date.now() >= LEGACY_END) return;
    const rankingDay = await generateProjectRankingDay({ env }, Date.now(), () => generatePeriodPopularitySnapshots({ env }));
    console.log(`Project daily ranking ready: ${rankingDay}`);
  },
};

export default worker;
