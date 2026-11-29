'use strict';
/**
 * services/metaApi.js
 * All Meta (Facebook / Instagram) API calls in one place.
 * MULTI-TENANT: Every function that calls Meta takes a `token` parameter
 * from the database (SocialConnection.pageAccessToken), NOT from .env
 */
const axios = require('axios');
const path  = require('path');
const fs    = require('fs');
const { execFile } = require('child_process');
const ffmpegPath = require('ffmpeg-static');

const IG_GRAPH = 'https://graph.instagram.com/v26.0';
const FB_GRAPH = 'https://graph.facebook.com/v21.0';

// ── Profile Fetchers ──────────────────────────────────────────────────────────

const fbProfileCache = new Map();
const FB_CACHE_MAX_SIZE = 500;
const FB_CACHE_TTL_MS   = 60 * 60 * 1000; // 1 hour

async function getFacebookUserProfile(psid, pageToken) {
    const cacheKey = `${psid}:${pageToken?.slice(-8)}`;
    const cached = fbProfileCache.get(cacheKey);
    if (cached && (Date.now() - cached.cachedAt < FB_CACHE_TTL_MS)) {
        return { name: cached.name, profilePic: cached.profilePic };
    }
    const token = pageToken || (process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
    if (!token) return { name: `FB User ${psid}`, profilePic: null };
    try {
        const res = await axios.get(
            `${FB_GRAPH}/${psid}?fields=first_name,last_name,profile_pic&access_token=${token}`
        );
        const name = `${res.data.first_name || ''} ${res.data.last_name || ''}`.trim() || `FB User ${psid}`;
        const profilePic = res.data.profile_pic || null;
        if (fbProfileCache.size >= FB_CACHE_MAX_SIZE) {
            const oldestKey = fbProfileCache.keys().next().value;
            fbProfileCache.delete(oldestKey);
        }
        fbProfileCache.set(cacheKey, { name, profilePic, cachedAt: Date.now() });
        return { name, profilePic };
    } catch (err) {
        return { name: `FB User ${psid}`, profilePic: null };
    }
}

async function getInstagramUserProfile(userId, igToken) {
    const token = igToken || (process.env.META_ACCESS_TOKEN || '').trim().replace(/^"|"$/g, '');
    try {
        const url  = `${IG_GRAPH}/${userId}?fields=name,profile_pic&access_token=${encodeURIComponent(token)}`;
        const res  = await fetch(url);
        const data = await res.json();
        return {
            name:       data?.name      || `User ${userId}`,
            profilePic: data?.profile_pic || null
        };
    } catch { return { name: `User ${userId}`, profilePic: null }; }
}

async function getInstagramMediaDetails(mediaId, igToken) {
    const token = igToken || (process.env.META_ACCESS_TOKEN || '').trim().replace(/^"|"$/g, '');
    try {
        const url = `${IG_GRAPH}/${mediaId}?fields=permalink,media_url,thumbnail_url&access_token=${encodeURIComponent(token)}`;
        return await (await fetch(url)).json();
    } catch { return null; }
}

// ── Analytics Fetchers (per-workspace token) ─────────────────────────────────

async function fetchIgFollowers(igToken) {
    const token = (igToken || process.env.META_ACCESS_TOKEN || '').trim().replace(/^"|"$/g, '');
    if (!token) return { followers: null, isReal: false };
    try {
        const url  = `${IG_GRAPH}/me?fields=id,followers_count,media_count,username,account_type&access_token=${encodeURIComponent(token)}`;
        const data = await (await fetch(url)).json();
        if (data && !data.error && data.followers_count !== undefined) {
            return { followers: data.followers_count, media_count: data.media_count || 0, username: data.username, account_type: data.account_type, isReal: true };
        }
    } catch(e) { /* silent */ }
    return { followers: null, isReal: false };
}

async function fetchFbFollowers(pageToken) {
    const token = (pageToken || process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
    if (!token) return { followers: null, isReal: false };
    try {
        const res = await axios.get(`${FB_GRAPH}/me?fields=fan_count,followers_count,name&access_token=${token}`);
        const followers = res.data.fan_count ?? res.data.followers_count ?? null;
        if (followers !== null) return { followers, name: res.data.name, isReal: true };
    } catch(e) { /* silent */ }
    return { followers: null, isReal: false };
}

// ── Post Publishers ──────────────────────────────────────────────────────────

const PUBLIC_URL = process.env.PUBLIC_URL || 'http://localhost:5001';

/**
 * Converts a still image (local /uploads/... or remote http URL) into a 5-second
 * 1080x1920 (9:16) H.264/AAC MP4 video clip so Meta's Graph API accepts it as a Reel.
 */
async function convertImageToReelVideo(mediaUrl, orgId = 'shared') {
    const folder = path.join(__dirname, '..', 'uploads', String(orgId));
    if (!fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true });

    let inputPath;
    let tempInput = false;

    if (mediaUrl.startsWith('/uploads/')) {
        const rel = mediaUrl.replace(/^\/+/, '').split('/').map(decodeURIComponent);
        inputPath = path.join(__dirname, '..', ...rel);
    } else {
        const imgRes = await axios.get(mediaUrl, { responseType: 'arraybuffer', headers: { 'User-Agent': 'Mozilla/5.0' } });
        inputPath = path.join(folder, `tmp-reel-img-${Date.now()}.jpg`);
        fs.writeFileSync(inputPath, Buffer.from(imgRes.data));
        tempInput = true;
    }

    const outFileName = `reel-${Date.now()}.mp4`;
    const outputPath  = path.join(folder, outFileName);

    const args = [
        '-y',
        '-loop', '1',
        '-i', inputPath,
        '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
        '-vf', 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p',
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-tune', 'stillimage',
        '-t', '5',
        '-r', '30',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-shortest',
        '-movflags', '+faststart',
        outputPath
    ];

    await new Promise((resolve, reject) => {
        execFile(ffmpegPath, args, (err, _stdout, stderr) => {
            if (tempInput && fs.existsSync(inputPath)) {
                try { fs.unlinkSync(inputPath); } catch {}
            }
            if (err) return reject(new Error(`FFmpeg image-to-reel conversion failed: ${stderr || err.message}`));
            resolve();
        });
    });

    const publicBase = (process.env.PUBLIC_URL || PUBLIC_URL).replace(/\/$/, '');
    return `${publicBase}/uploads/${encodeURIComponent(String(orgId))}/${encodeURIComponent(outFileName)}`;
}

async function uploadImageBinary(imageUrl, endpoint, token, extraFields = {}) {
    const imgRes = await axios.get(imageUrl, { responseType: 'arraybuffer', headers: { 'User-Agent': 'Mozilla/5.0' } });
    const buffer   = Buffer.from(imgRes.data);
    const mimeType = imgRes.headers['content-type']?.split(';')[0]?.trim() || 'image/jpeg';
    const extMap   = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };
    const ext      = extMap[mimeType] || 'jpg';
    const form     = new FormData();
    form.append('access_token', token);
    form.append('source', new Blob([buffer], { type: mimeType }), `upload.${ext}`);
    for (const [k, v] of Object.entries(extraFields)) form.append(k, String(v));
    const res = await fetch(endpoint, { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed binary image upload');
    return { data };
}

async function publishFbPhoto(mediaUrl, pageToken, fbEndpoint, extraFields = {}) {
    const isLocal     = mediaUrl.startsWith('/uploads/');
    const encodedPath = mediaUrl.split('/').map(encodeURIComponent).join('/');
    const fullUrl     = mediaUrl.startsWith('http') ? mediaUrl : `${PUBLIC_URL}${encodedPath}`;
    if (isLocal) return axios.post(fbEndpoint, { url: fullUrl, access_token: pageToken, ...extraFields });
    return uploadImageBinary(fullUrl, fbEndpoint, pageToken, extraFields);
}

/**
 * Publish a ScheduledPost to Facebook or Instagram.
 * Uses the page/IG token from the SocialConnection table — NOT .env
 */
async function publishPost(post, connection) {
    if (!connection) throw new Error(`No social connection found for post ${post.id}`);

    const fbToken = connection.pageAccessToken;
    const igToken = connection.userAccessToken || connection.pageAccessToken;

    if (post.platform === 'facebook') {
        if (post.postType === 'story') {
            if (!post.mediaUrl) throw new Error('Story requires media');
            const fullUrl = post.mediaUrl.startsWith('http') ? post.mediaUrl : `${PUBLIC_URL}${post.mediaUrl}`;
            const isVideo = /\.(mp4|mov)$/i.test(fullUrl);
            if (isVideo) {
                const vidRes  = await axios.get(fullUrl, { responseType: 'arraybuffer', headers: { 'User-Agent': 'Mozilla/5.0' } });
                const videoBuffer  = Buffer.from(vidRes.data);
                const startRes = await axios.post(`${FB_GRAPH}/me/video_stories`, { upload_phase: 'START', file_size: videoBuffer.length, access_token: fbToken });
                const { upload_session_id, video_id, start_offset } = startRes.data;
                await axios.post(`https://rupload.facebook.com/video-upload/v21.0/${video_id}`, videoBuffer, {
                    headers: { Authorization: `OAuth ${fbToken}`, offset: start_offset || '0', file_size: videoBuffer.length, 'Content-Type': 'application/octet-stream' }
                });
                await axios.post(`${FB_GRAPH}/me/video_stories`, { upload_phase: 'FINISH', upload_session_id, video_id, access_token: fbToken });
            } else {
                const photoRes = await publishFbPhoto(post.mediaUrl, fbToken, `${FB_GRAPH}/me/photos`, { published: 'false' });
                const photoId  = photoRes.data?.id;
                if (!photoId) throw new Error('Failed to get photo_id');
                await axios.post(`${FB_GRAPH}/me/photo_stories`, { photo_id: photoId, access_token: fbToken });
            }
        } else if (post.postType === 'reel') {
            let fullUrl = post.mediaUrl.startsWith('http') ? post.mediaUrl : `${PUBLIC_URL}${post.mediaUrl}`;
            if (!/\.(mp4|mov)(\?.*)?$/i.test(fullUrl)) {
                fullUrl = await convertImageToReelVideo(post.mediaUrl, post.organizationId || connection.organizationId);
            }
            await axios.post(`${FB_GRAPH}/me/videos`, { file_url: fullUrl, description: post.text || '', access_token: fbToken });
        } else {
            if (post.mediaUrl) {
                const fullUrl = post.mediaUrl.startsWith('http') ? post.mediaUrl : `${PUBLIC_URL}${post.mediaUrl}`;
                if (/\.(mp4|mov)$/i.test(fullUrl)) {
                    await axios.post(`${FB_GRAPH}/me/videos`, { file_url: fullUrl, description: post.text || '', access_token: fbToken });
                } else {
                    await publishFbPhoto(post.mediaUrl, fbToken, `${FB_GRAPH}/me/photos`, { message: post.text || '' });
                }
            } else {
                await axios.post(`${FB_GRAPH}/me/feed`, { message: post.text || '', access_token: fbToken });
            }
        }
    } else if (post.platform === 'instagram') {
        const meRes = await axios.get(`${IG_GRAPH}/me?fields=id&access_token=${igToken}`);
        const igId  = meRes.data.id;
        if (!post.mediaUrl) throw new Error('Instagram requires media to publish.');
        let fullUrl = post.mediaUrl.startsWith('http') ? post.mediaUrl : `${PUBLIC_URL}${post.mediaUrl}`;
        let isVideo = /\.(mp4|mov)(\?.*)?$/i.test(fullUrl);
        if (post.postType === 'reel' && !isVideo) {
            console.log(`[IG Reel] Auto-converting image ${post.mediaUrl} into 5s MP4 video clip...`);
            fullUrl = await convertImageToReelVideo(post.mediaUrl, post.organizationId || connection.organizationId);
            isVideo = true;
        }
        let mediaPayload = isVideo
            ? { video_url: fullUrl, media_type: 'REELS', caption: post.text || '', access_token: igToken }
            : { image_url: fullUrl, caption: post.text || '', access_token: igToken };
        if (post.postType === 'story') {
            mediaPayload = isVideo
                ? { video_url: fullUrl, media_type: 'STORIES', access_token: igToken }
                : { image_url: fullUrl, media_type: 'STORIES', access_token: igToken };
        } else if (post.postType === 'reel') {
            mediaPayload = { video_url: fullUrl, media_type: 'REELS', caption: post.text || '', share_to_feed: true, access_token: igToken };
        }
        const createRes = await axios.post(`${IG_GRAPH}/${igId}/media`, mediaPayload);
        const creationId = createRes.data.id;
        if (!creationId) throw new Error('Instagram media creation failed');

        // Poll container status on IG_GRAPH for ALL media types (images, stories, reels, videos)
        for (let i = 0; i < 15; i++) {
            await new Promise(r => setTimeout(r, 3000));
            try {
                const statusRes = await axios.get(`${IG_GRAPH}/${creationId}?fields=status_code,status&access_token=${igToken}`);
                const code = statusRes.data?.status_code;
                if (code === 'FINISHED' || code === 'PUBLISHED') break;
                if (code === 'ERROR' || code === 'EXPIRED') {
                    throw new Error(`Instagram media processing failed (${code})`);
                }
            } catch (err) {
                if (err.message?.startsWith('Instagram media processing failed')) throw err;
            }
        }

        // Publish container with retry if Instagram reports media is still finalizing (code 9007 / subcode 2207027)
        let lastErr = null;
        for (let attempt = 0; attempt < 5; attempt++) {
            try {
                await axios.post(`${IG_GRAPH}/${igId}/media_publish`, { creation_id: creationId, access_token: igToken });
                lastErr = null;
                break;
            } catch (err) {
                lastErr = err;
                const apiErr = err.response?.data?.error;
                if (apiErr?.code === 9007 || apiErr?.error_subcode === 2207027) {
                    await new Promise(r => setTimeout(r, 3000));
                    continue;
                }
                throw err;
            }
        }
        if (lastErr) throw lastErr;
    } else {
        throw new Error(`Unknown platform: ${post.platform}`);
    }
}

function decodeHtmlEntities(str) {
    if (!str) return '';
    return String(str)
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#039;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();
}

function extractMetaContent(html, attrName, attrValue) {
    const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r1 = new RegExp(`<meta[^>]+${attrName}=["']${escaped}["'][^>]+content=["']([^"']*)["']`, 'i');
    const r2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attrName}=["']${escaped}["']`, 'i');
    const m = html.match(r1) || html.match(r2);
    return m ? decodeHtmlEntities(m[1]) : null;
}

/**
 * Fallback OpenGraph lookup for public Facebook posts/reels when Graph API
 * denies read access (#10 / #200) on third-party Pages.
 */
async function fetchFacebookPostOpenGraph(postUrlOrId) {
    if (!postUrlOrId) return {};
    const targetUrl = String(postUrlOrId).startsWith('http')
        ? String(postUrlOrId)
        : `https://www.facebook.com/${postUrlOrId}`;
    try {
        const res = await fetch(targetUrl, {
            headers: { 'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' },
            signal: AbortSignal.timeout(8000)
        });
        const html = await res.text();
        if (!html) return {};

        const ogImage = extractMetaContent(html, 'property', 'og:image')
            || extractMetaContent(html, 'name', 'twitter:image');
        const ogUrl = extractMetaContent(html, 'property', 'og:url');
        const ogType = extractMetaContent(html, 'property', 'og:type');
        const ogTitle = extractMetaContent(html, 'property', 'og:title');
        const ogDesc = extractMetaContent(html, 'property', 'og:description')
            || extractMetaContent(html, 'name', 'description');

        let postAuthor = null;
        if (ogTitle && ogTitle.includes(' | ')) {
            const lastSeg = ogTitle.split(' | ').pop().trim();
            if (lastSeg && !/^facebook$/i.test(lastSeg)) postAuthor = lastSeg;
        }

        const canonicalUrl = ogUrl || targetUrl;
        let postMediaType = null;
        if (canonicalUrl.includes('/reel/')) postMediaType = 'REEL';
        else if ((ogType || '').toLowerCase().startsWith('video')) postMediaType = 'VIDEO';

        const isPlaceholderLogo = ogImage && /fb_icon|rsrc\.php\/v\d+\/.*facebook/i.test(ogImage);
        return {
            postMediaUrl: (ogImage && !isPlaceholderLogo) ? ogImage : null,
            postPermalink: ogUrl || null,
            postCaption: ogDesc || null,
            postAuthor,
            postMediaType
        };
    } catch {
        return {};
    }
}

module.exports = {
    getFacebookUserProfile, getInstagramUserProfile, getInstagramMediaDetails,
    fetchIgFollowers, fetchFbFollowers, publishPost, fetchFacebookPostOpenGraph,
    IG_GRAPH, FB_GRAPH
};
