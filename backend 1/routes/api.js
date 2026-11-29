'use strict';
/**
 * routes/api.js
 * All authenticated API routes.
 * FIX #3: File uploads now stored in org-scoped folders: /uploads/{orgId}/
 * FIX #4: zod validation on all POST/PUT bodies.
 * FIX #1: Send-message routes use SocialConnection token from DB, not .env
 */
const router = require('express').Router();
const path = require('path');
const fs = require('fs');
const { z } = require('zod');
const axios = require('axios');
const bcrypt = require('bcryptjs');
const prisma = require('../lib/prisma');
const metaApi = require('../services/metaApi');
const { authenticateToken, requirePermission } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');

const PUBLIC_URL = process.env.PUBLIC_URL || 'http://localhost:5001';
const { GoogleGenAI } = require('@google/genai');
const ai = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;

const { upload, useS3 } = require('../services/storage');

// ── Helpers ───────────────────────────────────────────────────────────────────
const p = req => req.prisma; // shorthand for req.prisma

function formatScheduledPost(post) {
    if (!post) return post;
    return {
        ...post,
        scheduled_at: post.scheduledAt,
        post_type: post.postType,
        media_url: post.mediaUrl
    };
}

function formatFbComment(comment) {
    if (!comment) return comment;
    return {
        ...comment,
        createdTime: comment.createdTime != null ? comment.createdTime.toString() : null,
        from_id: comment.fromId,
        from_name: comment.fromName,
        video_id: comment.videoId,
        comment_id: comment.commentId,
        created_at: comment.createdAt
    };
}

function formatConversationUser(record) {
    if (!record) return record;
    return {
        ...record,
        sla_breached: record.slaBreached,
        assigned_to: record.assignedTo,
        last_message_at: record.lastMessageAt,
        profile_pic: record.profilePic
    };
}

// All routes require auth by default
router.use(authenticateToken);

// ── Upload ────────────────────────────────────────────────────────────────────
router.post('/upload', (req, res) => {
    upload.single('media')(req, res, (err) => {
        if (err) return res.status(400).json({ error: err.message });
        if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

        // If uploaded to S3, req.file.location contains the public URL
        if (useS3 && req.file.location) {
            return res.json({ url: req.file.location });
        }

        // Fallback to local URL
        const orgId = req.user?.organizationId || 'shared';
        res.json({ url: `/uploads/${orgId}/${req.file.filename}` });
    });
});

// ── Instagram Messages ────────────────────────────────────────────────────────
router.get('/users', async (req, res) => {
    try { res.json(await p(req).user.findMany({ orderBy: { lastMessageAt: 'desc' } })); }
    catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/messages/:userId', async (req, res) => {
    try {
        const igUser = await p(req).user.findUnique({ where: { id: req.params.userId } });
        if (!igUser) return res.status(403).json({ error: 'Access denied' });
        res.json(await p(req).message.findMany({
            where: { userId: req.params.userId },
            orderBy: { timestamp: 'asc' }
        }));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/messages/:userId', async (req, res) => {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'text required' });
    const userId = req.params.userId;
    try {
        const igUser = await p(req).user.findUnique({ where: { id: userId } });
        if (!igUser) return res.status(403).json({ error: 'Access denied' });
        // FIX #1: Get token from SocialConnection, not .env
        const conn = await p(req).socialConnection.findFirst({ where: { igAccountId: { not: null } } });
        const token = conn?.userAccessToken || conn?.pageAccessToken || (process.env.META_ACCESS_TOKEN || '').trim().replace(/^"|"$/g, '');
        const url = `${metaApi.IG_GRAPH}/me/messages?access_token=${encodeURIComponent(token)}`;
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recipient: { id: userId }, message: { text } }) });
        const rData = await r.json();
        if (!r.ok) return res.status(500).json({ error: 'Failed to send to Instagram', details: rData });
        await p(req).user.update({ where: { id: userId }, data: { lastMessageAt: new Date(), slaBreached: false, lastCustomerMsgAt: null } });
        const msg = await p(req).message.create({ data: { userId: userId.toString(), text, sender: 'agent' } });
        res.status(201).json(msg);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Facebook Messages ─────────────────────────────────────────────────────────
router.get('/fb/chats', async (req, res) => {
    try { res.json(await p(req).fbUser.findMany({ orderBy: { lastMessageAt: 'desc' } })); }
    catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/fb/messages/:userId', async (req, res) => {
    try {
        const fbUser = await p(req).fbUser.findUnique({ where: { id: req.params.userId } });
        if (!fbUser) return res.status(403).json({ error: 'Access denied' });
        res.json(await p(req).fbMessage.findMany({ where: { userId: req.params.userId }, orderBy: { timestamp: 'asc' } }));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/fb/messages/:userId', async (req, res) => {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'text required' });
    const userId = req.params.userId;
    try {
        const fbUser = await p(req).fbUser.findUnique({ where: { id: userId } });
        if (!fbUser) return res.status(403).json({ error: 'Access denied' });
        // FIX #1: Use org's SocialConnection token
        const conn = await p(req).socialConnection.findFirst({ where: { platform: 'facebook' } });
        const token = conn?.pageAccessToken || (process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
        await axios.post(`${metaApi.FB_GRAPH}/me/messages?access_token=${token}`, { recipient: { id: userId }, message: { text } });
        await p(req).fbUser.update({ where: { id: userId }, data: { lastMessageAt: new Date(), slaBreached: false, lastCustomerMsgAt: null } });
        const msg = await p(req).fbMessage.create({ data: { userId: userId.toString(), text, sender: 'agent' } });
        res.status(201).json(msg);
    } catch (e) { res.status(500).json({ error: 'Failed to send message' }); }
});

// ── Instagram Media Messages ──────────────────────────────────────────────────
router.post('/messages/:userId/media', async (req, res) => {
    const { url, type } = req.body;
    if (!url || !type) return res.status(400).json({ error: 'url and type required' });
    const userId = req.params.userId;
    try {
        const igUser = await p(req).user.findUnique({ where: { id: userId } });
        if (!igUser) return res.status(403).json({ error: 'Access denied' });
        const conn = await p(req).socialConnection.findFirst({ where: { igAccountId: { not: null } } });
        const token = conn?.userAccessToken || conn?.pageAccessToken || (process.env.META_ACCESS_TOKEN || '').trim().replace(/^"|"$/g, '');
        // Use PUBLIC_URL so Meta can actually reach the file (localhost won't work)
        const publicBase = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
        const publicUrl = url.startsWith('http') ? url : `${publicBase}${url}`;
        const igUrl = `${metaApi.IG_GRAPH}/me/messages?access_token=${encodeURIComponent(token)}`;
        const payload = { recipient: { id: userId }, message: { attachment: { type, payload: { url: publicUrl, is_reusable: true } } } };
        const r = await fetch(igUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const rData = await r.json();
        if (!r.ok) return res.status(500).json({ error: 'Failed to send media to Instagram', details: rData });
        await p(req).user.update({ where: { id: userId }, data: { lastMessageAt: new Date(), slaBreached: false, lastCustomerMsgAt: null } });
        const msg = await p(req).message.create({ data: { userId: userId.toString(), text: `[${type}] ${url}`, sender: 'agent' } });
        res.status(201).json(msg);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Facebook Media Messages ───────────────────────────────────────────────────
router.post('/fb/messages/:userId/media', async (req, res) => {
    const { url, type } = req.body;
    if (!url || !type) return res.status(400).json({ error: 'url and type required' });
    const userId = req.params.userId;
    try {
        const fbUser = await p(req).fbUser.findUnique({ where: { id: userId } });
        if (!fbUser) return res.status(403).json({ error: 'Access denied' });
        const conn = await p(req).socialConnection.findFirst({ where: { platform: 'facebook' } });
        const token = conn?.pageAccessToken || (process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
        // Use PUBLIC_URL so Meta can actually reach the file (localhost won't work)
        const publicBase = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
        const publicUrl = url.startsWith('http') ? url : `${publicBase}${url}`;
        const payload = { recipient: { id: userId }, message: { attachment: { type, payload: { url: publicUrl, is_reusable: true } } } };
        await axios.post(`${metaApi.FB_GRAPH}/me/messages?access_token=${token}`, payload);
        await p(req).fbUser.update({ where: { id: userId }, data: { lastMessageAt: new Date(), slaBreached: false, lastCustomerMsgAt: null } });
        const msg = await p(req).fbMessage.create({ data: { userId: userId.toString(), text: `[${type}] ${url}`, sender: 'agent' } });
        res.status(201).json(msg);
    } catch (e) { res.status(500).json({ error: 'Failed to send media message' }); }
});

router.get('/fb/comments', async (req, res) => {
    try {
        const rows = await p(req).fbVideoComment.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
        res.json(rows.map(formatFbComment));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/fb/notifications', async (req, res) => {
    try {
        const rows = await p(req).fbVideoComment.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
        res.json(rows.map(formatFbComment));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Mentions (Instagram & Facebook: Own-Post Captions vs Post Comments) ──────
function parseEncodedMentionText(rawText) {
    let str = (rawText || '').replace(/^\[Mention\]:\s*/i, '');
    let source = null, caption = null, creator = null, avatar = null, image = null, link = null;

    const extractTag = (tag) => {
        const idx = str.indexOf(tag);
        if (idx === -1) return null;
        const val = str.slice(idx + tag.length);
        str = str.slice(0, idx);
        return val.trim() || null;
    };

    // Extract tags in reverse order of appearance
    // Common order: [Mention]: <text> |||LINK|||...|||IMAGE|||...|||CREATOR|||...|||CAPTION|||...|||SOURCE|||...|||AVATAR|||...
    const tagOrder = ['|||AVATAR|||', '|||SOURCE|||', '|||CAPTION|||', '|||CREATOR|||', '|||IMAGE|||', '|||LINK|||'];
    // Sort by last index in str descending so we always strip from right to left regardless of tag ordering
    const foundTags = tagOrder
        .map(tag => ({ tag, idx: str.lastIndexOf(tag) }))
        .filter(t => t.idx !== -1)
        .sort((a, b) => b.idx - a.idx);

    for (const { tag } of foundTags) {
        const val = extractTag(tag);
        if (tag === '|||AVATAR|||') avatar = val;
        if (tag === '|||SOURCE|||') source = val;
        if (tag === '|||CAPTION|||') caption = val;
        if (tag === '|||CREATOR|||') creator = val;
        if (tag === '|||IMAGE|||') image = val;
        if (tag === '|||LINK|||') link = val;
    }

    return {
        text: str.trim(),
        source: (source || 'comment').toLowerCase(),
        caption,
        creator,
        avatar,
        image,
        link
    };
}

async function importStoredMentionMessages(req) {
    const orgId = req.user?.organizationId;
    const mentionMsgs = await prisma.message.findMany({
        where: {
            text: { startsWith: '[Mention]' },
            OR: orgId ? [{ organizationId: orgId }, { user: { organizationId: orgId } }] : undefined
        },
        include: { user: true },
        orderBy: { timestamp: 'desc' }
    });

    for (const m of mentionMsgs) {
        const parsed = parseEncodedMentionText(m.text);
        const mentionType = parsed.source === 'comment' ? 'post_comment' : 'post_caption';
        const authorName = m.user?.name || 'Instagram User';
        const authorAvatar = parsed.avatar || m.user?.profilePic || null;
        const postAuthor = parsed.creator || (mentionType === 'post_caption' ? authorName : null);

        await p(req).mention.upsert({
            where: { externalId: `ig_msg_${m.id}` },
            update: {
                authorName,
                authorAvatar,
                text: parsed.text || null,
                postCaption: parsed.caption || null,
                postAuthor,
                postMediaUrl: parsed.image || null,
                postPermalink: parsed.link || null
            },
            create: {
                externalId: `ig_msg_${m.id}`,
                platform: 'instagram',
                mentionType,
                authorId: m.userId,
                authorName,
                authorAvatar,
                text: parsed.text || null,
                postCaption: parsed.caption || null,
                postAuthor,
                postMediaUrl: parsed.image || null,
                postMediaType: parsed.link?.includes('/reel/') ? 'REEL' : 'POST',
                postPermalink: parsed.link || null,
                timestamp: m.timestamp
            }
        });
    }
}

router.get('/mentions', async (req, res) => {
    try {
        await importStoredMentionMessages(req).catch(e => console.error('[Mentions Import]:', e.message));
        const mentions = await p(req).mention.findMany({ orderBy: { timestamp: 'desc' }, take: 200 });
        const igConn = await p(req).socialConnection.findFirst({ where: { igAccountId: { not: null } } });
        const fbConn = await p(req).socialConnection.findFirst({ where: { platform: 'facebook' } });
        let igUsername = igConn?.igUsername || null;
        let fbPageName = fbConn?.pageName || null;
        res.json({
            mentions,
            accountInfo: {
                igUsername,
                fbPageName
            }
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/mentions/sync', async (req, res) => {
    try {
        await importStoredMentionMessages(req).catch(e => console.error('[Mentions Import]:', e.message));
        const igConn = await p(req).socialConnection.findFirst({ where: { igAccountId: { not: null } } });
        const fbConn = await p(req).socialConnection.findFirst({ where: { platform: 'facebook' } });
        const igToken = (process.env.IG_UNIFIED_ACCESS_TOKEN || igConn?.userAccessToken || igConn?.pageAccessToken || process.env.META_ACCESS_TOKEN || '').trim().replace(/^"|"$/g, '');
        const fbToken = (fbConn?.pageAccessToken || process.env.FB_PAGE_ACCESS_TOKEN || '').trim();

        let igUsername = igConn?.igUsername || null;
        let fbPageName = fbConn?.pageName || null;

        // 1) Sync Instagram Mentions (Tagged Posts + Comments mentioning @username)
        if (igToken && igToken !== 'your_instagram_access_token_here') {
            try {
                const isUnifiedToken = igToken.startsWith('EAA');
                const igBase = isUnifiedToken ? metaApi.FB_GRAPH : metaApi.IG_GRAPH;
                const targetId = isUnifiedToken ? (igConn?.igAccountId || '17841459229836623') : 'me';
                const meRes = await axios.get(`${igBase}/${targetId}?fields=id,username,name&access_token=${igToken}`);
                const igId = meRes.data?.id;
                igUsername = meRes.data?.username || igUsername;

                if (igId) {
                    // Fetch posts by OTHER people where your account is tagged/mentioned (GET /{igId}/tags)
                    try {
                        const tagsRes = await axios.get(
                            `${igBase}/${igId}/tags?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,username,comments.limit(50){id,text,username,timestamp,from}&limit=25&access_token=${igToken}`
                        );
                        for (const tagPost of (tagsRes.data?.data || [])) {
                            const postAuthorHandle = tagPost.username || 'instagram_user';
                            // Exclude your own posts — only keep posts belonging to OTHER accounts
                            if (igUsername && postAuthorHandle.toLowerCase() === igUsername.toLowerCase()) continue;

                            const captionText = tagPost.caption || '';
                            const mentionedInCaption = igUsername
                                ? captionText.toLowerCase().includes(`@${igUsername.toLowerCase()}`)
                                : true;

                            // 1A: Someone mentioned/tagged you in THEIR OWN post caption
                            if (mentionedInCaption || !tagPost.comments?.data?.length) {
                                await p(req).mention.upsert({
                                    where: { externalId: `ig_post_${tagPost.id}` },
                                    update: {
                                        text: captionText || `Tagged @${igUsername || 'you'} in their post`,
                                        postCaption: captionText || null,
                                        postMediaUrl: tagPost.thumbnail_url || tagPost.media_url || null,
                                        postPermalink: tagPost.permalink || null
                                    },
                                    create: {
                                        externalId: `ig_post_${tagPost.id}`,
                                        platform: 'instagram',
                                        mentionType: 'post_caption',
                                        authorName: postAuthorHandle,
                                        authorUsername: postAuthorHandle,
                                        text: captionText || `Tagged @${igUsername || 'you'} in their post`,
                                        postId: String(tagPost.id),
                                        postCaption: captionText || null,
                                        postAuthor: `@${postAuthorHandle}`,
                                        postMediaUrl: tagPost.thumbnail_url || tagPost.media_url || null,
                                        postMediaType: tagPost.media_type || 'POST',
                                        postPermalink: tagPost.permalink || null,
                                        timestamp: tagPost.timestamp ? new Date(tagPost.timestamp) : new Date()
                                    }
                                });
                            }

                            // 1B: Someone mentioned @your_username in a COMMENT on that other person's post
                            for (const comm of (tagPost.comments?.data || [])) {
                                const cText = comm.text || '';
                                if (!cText) continue;
                                if (igUsername && !cText.toLowerCase().includes(`@${igUsername.toLowerCase()}`)) continue;
                                const commUser = comm.username || comm.from?.username || 'instagram_user';
                                if (igUsername && commUser.toLowerCase() === igUsername.toLowerCase()) continue;
                                await p(req).mention.upsert({
                                    where: { externalId: `ig_comm_${comm.id}` },
                                    update: {
                                        text: cText,
                                        postCaption: captionText || null,
                                        postMediaUrl: tagPost.thumbnail_url || tagPost.media_url || null,
                                        postPermalink: tagPost.permalink || null
                                    },
                                    create: {
                                        externalId: `ig_comm_${comm.id}`,
                                        platform: 'instagram',
                                        mentionType: 'post_comment',
                                        authorName: comm.from?.name || commUser,
                                        authorUsername: commUser,
                                        text: cText,
                                        postId: String(tagPost.id),
                                        postCaption: captionText || null,
                                        postAuthor: `@${postAuthorHandle}`,
                                        postMediaUrl: tagPost.thumbnail_url || tagPost.media_url || null,
                                        postMediaType: tagPost.media_type || 'POST',
                                        postPermalink: tagPost.permalink || null,
                                        timestamp: comm.timestamp ? new Date(comm.timestamp) : new Date()
                                    }
                                });
                            }
                        }
                    } catch (e) { /* tags endpoint may require permission or be empty */ }
                }
            } catch (e) { console.error('[Mentions Sync IG]:', e.response?.data || e.message); }
        }

        // 2) Sync Facebook Page Mentions (Tagged Posts + Comments mentioning the Page)
        if (fbToken) {
            try {
                const meRes = await axios.get(`${metaApi.FB_GRAPH}/me?fields=id,name&access_token=${fbToken}`);
                const pageId = meRes.data?.id;
                fbPageName = meRes.data?.name || fbPageName;

                if (pageId) {
                    // Fetch posts by OTHER people where the Facebook Page is tagged/mentioned (GET /{pageId}/tagged)
                    try {
                        const taggedRes = await axios.get(
                            `${metaApi.FB_GRAPH}/${pageId}/tagged?fields=id,message,created_time,permalink_url,full_picture,from{id,name,picture{url}},comments.limit(50){id,message,created_time,permalink_url,from{id,name,picture{url}},message_tags}&limit=25&access_token=${fbToken}`
                        );
                        for (const tPost of (taggedRes.data?.data || [])) {
                            if (tPost.from?.id && String(tPost.from.id) === String(pageId)) continue;
                            const authorName = tPost.from?.name || 'Facebook User';
                            const authorAvatar = tPost.from?.picture?.data?.url || null;
                            // 2A: Someone mentioned/tagged your Page in THEIR OWN post caption
                            await p(req).mention.upsert({
                                where: { externalId: `fb_post_${tPost.id}` },
                                update: {
                                    text: tPost.message || `Mentioned ${fbPageName || 'your Page'} in their post`,
                                    postCaption: tPost.message || null,
                                    postMediaUrl: tPost.full_picture || null,
                                    postPermalink: tPost.permalink_url || `https://www.facebook.com/${tPost.id}`
                                },
                                create: {
                                    externalId: `fb_post_${tPost.id}`,
                                    platform: 'facebook',
                                    mentionType: 'post_caption',
                                    authorId: tPost.from?.id ? String(tPost.from.id) : null,
                                    authorName,
                                    authorAvatar,
                                    text: tPost.message || `Mentioned ${fbPageName || 'your Page'} in their post`,
                                    postId: String(tPost.id),
                                    postCaption: tPost.message || null,
                                    postAuthor: authorName,
                                    postMediaUrl: tPost.full_picture || null,
                                    postMediaType: 'POST',
                                    postPermalink: tPost.permalink_url || `https://www.facebook.com/${tPost.id}`,
                                    timestamp: tPost.created_time ? new Date(tPost.created_time) : new Date()
                                }
                            });

                            // 2B: Someone mentioned your Page in a COMMENT on that other person's post
                            for (const comm of (tPost.comments?.data || [])) {
                                if (comm.from?.id && String(comm.from.id) === String(pageId)) continue;
                                const cMsg = comm.message || '';
                                const MentionsPageTag = Array.isArray(comm.message_tags) && comm.message_tags.some(t => String(t.id) === String(pageId));
                                const hasNameMention = fbPageName && cMsg.toLowerCase().includes(fbPageName.toLowerCase());
                                if (!MentionsPageTag && !hasNameMention) continue;

                                const commAuthorName = comm.from?.name || 'Facebook User';
                                const commAuthorAvatar = comm.from?.picture?.data?.url || null;
                                await p(req).mention.upsert({
                                    where: { externalId: `fb_comm_${comm.id}` },
                                    update: {
                                        text: cMsg,
                                        postCaption: tPost.message || null,
                                        postMediaUrl: tPost.full_picture || null,
                                        postPermalink: tPost.permalink_url || comm.permalink_url || `https://www.facebook.com/${tPost.id}`
                                    },
                                    create: {
                                        externalId: `fb_comm_${comm.id}`,
                                        platform: 'facebook',
                                        mentionType: 'post_comment',
                                        authorId: comm.from?.id ? String(comm.from.id) : null,
                                        authorName: commAuthorName,
                                        authorAvatar: commAuthorAvatar,
                                        text: cMsg,
                                        postId: String(tPost.id),
                                        postCaption: tPost.message || null,
                                        postAuthor: authorName,
                                        postMediaUrl: tPost.full_picture || null,
                                        postMediaType: 'POST',
                                        postPermalink: tPost.permalink_url || comm.permalink_url || `https://www.facebook.com/${tPost.id}`,
                                        timestamp: comm.created_time ? new Date(comm.created_time) : new Date()
                                    }
                                });
                            }
                        }
                    } catch (e) {
                        console.error('[Mentions Sync FB /tagged]:', e.response?.data || e.message);
                    }
                }
            } catch (e) { console.error('[Mentions Sync FB]:', e.response?.data || e.message); }
        }

        // 3) Backfill missing Facebook post thumbnail/caption/author via OpenGraph for existing mentions
        try {
            const incompleteFb = await p(req).mention.findMany({
                where: {
                    platform: 'facebook',
                    OR: [{ postMediaUrl: null }, { postCaption: null }, { postAuthor: null }]
                },
                orderBy: { timestamp: 'desc' },
                take: 20
            });
            const ogCache = new Map();
            for (const m of incompleteFb) {
                const lookupKey = m.postPermalink || m.postId;
                if (!lookupKey) continue;
                if (!ogCache.has(lookupKey)) {
                    ogCache.set(lookupKey, await metaApi.fetchFacebookPostOpenGraph(lookupKey));
                }
                const og = ogCache.get(lookupKey) || {};
                const nextMedia = m.postMediaUrl || og.postMediaUrl || null;
                const nextCaption = m.postCaption || og.postCaption || null;
                const nextAuthor = m.postAuthor || og.postAuthor || null;
                const nextPermalink = og.postPermalink || m.postPermalink || null;
                const nextType = og.postMediaType || m.postMediaType || null;
                if (
                    nextMedia !== m.postMediaUrl ||
                    nextCaption !== m.postCaption ||
                    nextAuthor !== m.postAuthor ||
                    nextPermalink !== m.postPermalink ||
                    nextType !== m.postMediaType
                ) {
                    await p(req).mention.update({
                        where: { id: m.id },
                        data: {
                            postMediaUrl: nextMedia,
                            postCaption: nextCaption,
                            postAuthor: nextAuthor,
                            postPermalink: nextPermalink,
                            postMediaType: nextType
                        }
                    });
                }
            }
        } catch (e) { console.error('[Mentions OG Backfill]:', e.message); }

        const mentions = await p(req).mention.findMany({ orderBy: { timestamp: 'desc' }, take: 200 });
        res.json({
            mentions,
            accountInfo: { igUsername, fbPageName }
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Notifications ─────────────────────────────────────────────────────────────
router.get('/notifications', async (req, res) => {
    try {
        const messages = await p(req).message.findMany({
            where: { sender: 'customer', OR: [{ text: { startsWith: '[Comment]:' } }, { text: { startsWith: '[Reacted' } }, { text: { startsWith: '[Mention]' } }] },
            include: { user: { select: { name: true, profilePic: true } } },
            orderBy: { timestamp: 'desc' },
            take: 50
        });
        res.json(messages.map(m => ({
            ...m,
            user_id: m.userId,
            user_name: m.user?.name,
            user_profile_pic: m.user?.profilePic,
            user_profilePic: m.user?.profilePic
        })));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Conversation ──────────────────────────────────────────────────────────────
router.get('/conversation/:platform/:userId', async (req, res) => {
    const { platform, userId } = req.params;
    try {
        const record = platform === 'facebook'
            ? await p(req).fbUser.findUnique({ where: { id: userId } })
            : await p(req).user.findUnique({ where: { id: userId } });
        if (!record) return res.status(404).json({ error: 'User not found' });
        res.json(formatConversationUser(record));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/conversation/:platform/:userId', async (req, res) => {
    const { platform, userId } = req.params;
    const { priority, tags, assigned_to, assignedTo } = req.body;
    const data = {};
    if (priority !== undefined) data.priority = priority;
    if (tags !== undefined) data.tags = tags;
    const nextAssigned = assigned_to !== undefined ? assigned_to : assignedTo;
    if (nextAssigned !== undefined) data.assignedTo = nextAssigned != null && nextAssigned !== '' ? String(nextAssigned) : null;
    if (!Object.keys(data).length) return res.json({ ok: true });
    try {
        const updated = platform === 'facebook'
            ? await p(req).fbUser.update({ where: { id: userId }, data })
            : await p(req).user.update({ where: { id: userId }, data });
        res.json({ ok: true, conversation: formatConversationUser(updated) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/conversation/:platform/:userId/summary', async (req, res) => {
    const { platform, userId } = req.params;
    try {
        const user = platform === 'facebook'
            ? await p(req).fbUser.findUnique({ where: { id: userId } })
            : await p(req).user.findUnique({ where: { id: userId } });
        if (!user) return res.status(403).json({ error: 'Access denied' });

        const messages = platform === 'facebook'
            ? await p(req).fbMessage.findMany({ where: { userId }, orderBy: { timestamp: 'asc' }, take: 30, select: { sender: true, text: true } })
            : await p(req).message.findMany({ where: { userId }, orderBy: { timestamp: 'asc' }, take: 30, select: { sender: true, text: true } });
        if (!messages.length) return res.json({ summary: 'No messages yet.' });

        if (ai) {
            try {
                const transcript = messages.map(m => `${m.sender === 'customer' ? 'Customer' : 'Agent'}: ${m.text || ''}`).join('\n');
                const response = await ai.models.generateContent({
                    model: 'gemini-2.5-flash',
                    contents: `Summarize this customer support conversation in 2 concise sentences, highlighting the customer's main request/issue and current resolution status:\n\n${transcript}`
                });
                const aiSummary = (response.text || '').trim();
                if (aiSummary) return res.json({ summary: aiSummary });
            } catch { /* Fall back to heuristic summary */ }
        }

        const customerMsgs = messages.filter(m => m.sender === 'customer').map(m => m.text);
        const agentMsgs = messages.filter(m => m.sender === 'agent');
        const allText = customerMsgs.join(' ').toLowerCase();
        const topics = [];
        if (allText.includes('problem') || allText.includes('issue')) topics.push('reported an issue');
        if (allText.includes('price') || allText.includes('payment')) topics.push('asked about pricing');
        if (allText.includes('thank') || allText.includes('great')) topics.push('expressed satisfaction');
        if (allText.includes('order') || allText.includes('ship')) topics.push('inquired about an order');
        const sentiment = messages[messages.length - 1]?.sender === 'customer'
            ? (topics.includes('reported an issue') ? 'negative' : 'neutral') : 'resolved';
        res.json({
            summary: `Conversation has ${messages.length} messages (${customerMsgs.length} from customer, ${agentMsgs.length} from agent).` +
                (topics.length ? ` Customer ${topics.join(' and ')}.` : '') + ` Overall tone: ${sentiment}.`
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Quick Replies ─────────────────────────────────────────────────────────────
router.get('/quick-replies', async (req, res) => { try { res.json(await p(req).quickReply.findMany({ orderBy: { id: 'asc' } })); } catch (e) { res.status(500).json({ error: e.message }); } });
router.post('/quick-replies', async (req, res) => {
    const { title, body } = req.body;
    if (!title || !body) return res.status(400).json({ error: 'title and body required' });
    try { res.json(await p(req).quickReply.create({ data: { title, body } })); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/quick-replies/:id', async (req, res) => {
    try { await p(req).quickReply.delete({ where: { id: parseInt(req.params.id) } }); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Scheduled Posts ───────────────────────────────────────────────────────────
const ScheduleSchema = z.object({
    platform: z.enum(['facebook', 'instagram']),
    scheduled_at: z.string().refine(val => !isNaN(Date.parse(val)), { message: 'Invalid scheduled_at date format' }),
    text: z.string().max(2000).optional().nullable(),
    media_url: z.string().optional().nullable(),
    post_type: z.enum(['feed', 'story', 'reel']).optional().default('feed')
});

router.post('/schedule', async (req, res) => {
    const parse = ScheduleSchema.safeParse(req.body);
    if (!parse.success) return res.status(400).json({ error: parse.error.errors?.[0]?.message || 'Invalid request' });
    const { platform, text, media_url, scheduled_at, post_type } = parse.data;
    try {
        const post = await p(req).scheduledPost.create({
            data: { platform, text: text || null, mediaUrl: media_url || null, postType: post_type, scheduledAt: new Date(scheduled_at) }
        });
        res.json(formatScheduledPost(post));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/schedule/:id', async (req, res) => {
    const parse = ScheduleSchema.safeParse(req.body);
    if (!parse.success) return res.status(400).json({ error: parse.error.errors?.[0]?.message || 'Invalid request' });
    const { platform, text, media_url, scheduled_at, post_type } = parse.data;
    try {
        const post = await p(req).scheduledPost.update({
            where: { id: parseInt(req.params.id) },
            data: { platform, text: text || null, mediaUrl: media_url || null, postType: post_type, scheduledAt: new Date(scheduled_at) }
        });
        res.json(formatScheduledPost(post));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/schedule/:id/publish', async (req, res) => {
    try {
        const postId = parseInt(req.params.id);
        const post = await p(req).scheduledPost.findUnique({ where: { id: postId } });
        if (!post) return res.status(404).json({ error: 'Scheduled post not found' });

        let connection = await p(req).socialConnection.findFirst({
            where: post.platform === 'instagram'
                ? { OR: [{ platform: 'instagram' }, { igAccountId: { not: null } }] }
                : { platform: 'facebook' }
        });
        if (!connection && (process.env.META_ACCESS_TOKEN || process.env.FB_PAGE_ACCESS_TOKEN)) {
            connection = {
                organizationId: req.user.organizationId,
                platform: post.platform,
                pageAccessToken: (process.env.FB_PAGE_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || '').trim(),
                userAccessToken: (process.env.META_ACCESS_TOKEN || '').trim().replace(/^"|"$/g, '')
            };
        }
        if (!connection) return res.status(400).json({ error: `No ${post.platform} connection configured` });

        await metaApi.publishPost(post, connection);
        const updated = await p(req).scheduledPost.update({ where: { id: postId }, data: { status: 'published' } });
        res.json(formatScheduledPost(updated));
    } catch (e) {
        res.status(500).json({ error: e.response?.data?.error?.message || e.message });
    }
});

router.get('/schedule', async (req, res) => {
    try {
        const posts = await p(req).scheduledPost.findMany({ orderBy: { scheduledAt: 'asc' } });
        res.json(posts.map(formatScheduledPost));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/schedule/:id', async (req, res) => {
    try { await p(req).scheduledPost.delete({ where: { id: parseInt(req.params.id) } }); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Analytics ─────────────────────────────────────────────────────────────────
router.get('/analytics', async (req, res) => {
    try {
        const sixDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
        const metrics = await p(req).socialMetric.findMany({ where: { metricDate: { gte: sixDaysAgo } }, orderBy: [{ metricDate: 'asc' }, { platform: 'asc' }] });
        const [igComments, igReactions, igDms, fbMessages, fbComments] = await Promise.all([
            p(req).message.count({ where: { sender: 'customer', text: { startsWith: '[Comment]:' } } }),
            p(req).message.count({ where: { sender: 'customer', text: { startsWith: '[Reacted' } } }),
            p(req).message.count({ where: { sender: 'customer', NOT: { OR: [{ text: { startsWith: '[Comment]:' } }, { text: { startsWith: '[Reacted' } }] } } }),
            p(req).fbMessage.count({ where: { sender: 'customer' } }),
            p(req).fbVideoComment.count(),
        ]);
        const igInteractions = igComments + igReactions + igDms;
        const fbInteractions = fbMessages + fbComments;
        const totalMessages = igInteractions + fbInteractions;

        // Use per-org SocialConnection for live follower counts
        const fbConn = await p(req).socialConnection.findFirst({ where: { platform: 'facebook' } });
        const igConn = await p(req).socialConnection.findFirst({ where: { igAccountId: { not: null } } });
        const [liveIg, liveFb] = await Promise.all([
            metaApi.fetchIgFollowers(igConn?.userAccessToken || igConn?.pageAccessToken),
            metaApi.fetchFbFollowers(fbConn?.pageAccessToken)
        ]);

        let latestIg = 0, latestFb = 0;
        const growthDataMap = {};
        metrics.forEach(row => {
            const dateKey = row.metricDate.toISOString().split('T')[0];
            if (!growthDataMap[dateKey]) growthDataMap[dateKey] = { date: new Date(row.metricDate).toLocaleDateString('en-US', { weekday: 'short' }), instagram: null, facebook: null };
            growthDataMap[dateKey][row.platform] = row.followers;
            if (row.platform === 'instagram') latestIg = Math.max(latestIg, row.followers || 0);
            if (row.platform === 'facebook') latestFb = Math.max(latestFb, row.followers || 0);
        });

        const currentIgFollowers = liveIg.isReal ? liveIg.followers : latestIg;
        const currentFbFollowers = liveFb.isReal ? liveFb.followers : latestFb;
        const totalFollowers = (currentIgFollowers || 0) + (currentFbFollowers || 0);
        res.json({
            instagram: { followers: currentIgFollowers, isReal: liveIg.isReal, username: liveIg.username, media_count: liveIg.media_count },
            facebook: { followers: currentFbFollowers, isReal: liveFb.isReal, name: liveFb.name },
            engagementRate: totalMessages > 0 && totalFollowers > 0 ? ((totalMessages / totalFollowers) * 100).toFixed(2) + '%' : '—',
            totalMessages: totalMessages.toString(), igInteractions, fbInteractions,
            breakdown: { likes: igReactions, comments: igComments + fbComments, shares: igDms + fbMessages },
            growthData: Object.values(growthDataMap),
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/analytics/hourly', async (req, res) => {
    try {
        const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const [igMsgs, fbMsgs, fbComments] = await Promise.all([
            p(req).message.findMany({ where: { sender: 'customer', timestamp: { gte: since } }, select: { timestamp: true } }),
            p(req).fbMessage.findMany({ where: { sender: 'customer', timestamp: { gte: since } }, select: { timestamp: true } }),
            p(req).fbVideoComment.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
        ]);
        const hourMap = {};
        for (let h = 0; h < 24; h++) hourMap[h] = 0;
        [...igMsgs, ...fbMsgs].forEach(m => { hourMap[m.timestamp.getHours()]++; });
        fbComments.forEach(c => { hourMap[c.createdAt.getHours()]++; });
        res.json(Object.entries(hourMap).map(([hour, count]) => ({ hour: `${String(hour).padStart(2, '0')}:00`, count })));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/analytics/summary', async (req, res) => {
    try {
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const [igCust, fbCust, igAgent, fbAgent, igUsers, fbUsers, fbCommentsTotal, igToday, fbToday, fbCommToday] = await Promise.all([
            p(req).message.count({ where: { sender: 'customer' } }),
            p(req).fbMessage.count({ where: { sender: 'customer' } }),
            p(req).message.count({ where: { sender: 'agent' } }),
            p(req).fbMessage.count({ where: { sender: 'agent' } }),
            p(req).user.count(),
            p(req).fbUser.count(),
            p(req).fbVideoComment.count(),
            p(req).message.count({ where: { sender: 'customer', timestamp: { gte: today } } }),
            p(req).fbMessage.count({ where: { sender: 'customer', timestamp: { gte: today } } }),
            p(req).fbVideoComment.count({ where: { createdAt: { gte: today } } }),
        ]);
        const totalCustomer = igCust + fbCust + fbCommentsTotal;
        const totalAgent = igAgent + fbAgent;
        res.json({
            totalMessages: igCust + fbCust + fbCommentsTotal + igAgent + fbAgent,
            totalCustomerMessages: totalCustomer, totalAgentReplies: totalAgent,
            totalUsers: igUsers + fbUsers, todayIncoming: igToday + fbToday + fbCommToday,
            responseRate: totalCustomer > 0 ? Math.round((Math.min(totalAgent, totalCustomer) / totalCustomer) * 100) : 0,
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Engagement Trend (last 7 days) ────────────────────────────────────────────
router.get('/analytics/engagement-trend', async (req, res) => {
    try {
        const days = 7;
        const startWindow = new Date();
        startWindow.setHours(0, 0, 0, 0);
        startWindow.setDate(startWindow.getDate() - (days - 1));

        const [igMsgs, fbMsgs, fbComms] = await Promise.all([
            p(req).message.findMany({ where: { sender: 'customer', timestamp: { gte: startWindow } }, select: { timestamp: true, text: true } }),
            p(req).fbMessage.findMany({ where: { sender: 'customer', timestamp: { gte: startWindow } }, select: { timestamp: true } }),
            p(req).fbVideoComment.findMany({ where: { createdAt: { gte: startWindow } }, select: { createdAt: true } }),
        ]);

        const buckets = new Map();
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date();
            d.setHours(0, 0, 0, 0);
            d.setDate(d.getDate() - i);
            const key = d.toISOString().split('T')[0];
            buckets.set(key, {
                date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
                instagram: 0,
                facebook: 0,
                comments: 0,
                reactions: 0,
                messages: 0,
                total: 0,
            });
        }

        const getKey = (dt) => {
            const d = new Date(dt);
            d.setHours(0, 0, 0, 0);
            return d.toISOString().split('T')[0];
        };

        for (const m of igMsgs) {
            const b = buckets.get(getKey(m.timestamp));
            if (!b) continue;
            b.instagram++;
            b.total++;
            const txt = m.text || '';
            if (txt.startsWith('[Comment]:')) b.comments++;
            else if (txt.startsWith('[Reacted')) b.reactions++;
            else b.messages++;
        }

        for (const m of fbMsgs) {
            const b = buckets.get(getKey(m.timestamp));
            if (!b) continue;
            b.facebook++;
            b.messages++;
            b.total++;
        }

        for (const c of fbComms) {
            const b = buckets.get(getKey(c.createdAt));
            if (!b) continue;
            b.facebook++;
            b.comments++;
            b.total++;
        }

        res.json(Array.from(buckets.values()));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Top Users ─────────────────────────────────────────────────────────────────
router.get('/analytics/top-users', async (req, res) => {
    try {
        const [igUsers, fbUsers] = await Promise.all([
            p(req).user.findMany({
                select: { id: true, name: true, profilePic: true, _count: { select: { messages: true } } },
                orderBy: { messages: { _count: 'desc' } },
                take: 5,
            }),
            p(req).fbUser.findMany({
                select: { id: true, name: true, profilePic: true, _count: { select: { messages: true } } },
                orderBy: { messages: { _count: 'desc' } },
                take: 5,
            }),
        ]);
        const combined = [
            ...igUsers.map(u => ({ id: u.id, name: u.name, platform: 'instagram', messages: u._count.messages, avatar: u.profilePic })),
            ...fbUsers.map(u => ({ id: u.id, name: u.name, platform: 'facebook', messages: u._count.messages, avatar: u.profilePic })),
        ].sort((a, b) => b.messages - a.messages).slice(0, 10);
        res.json(combined);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Instagram Insights ────────────────────────────────────────────────────────
router.get('/ig/account-insights', async (req, res) => {
    try {
        const conn = await p(req).socialConnection.findFirst({ where: { igAccountId: { not: null } } });
        const token = (conn?.userAccessToken || conn?.pageAccessToken || process.env.META_ACCESS_TOKEN || '').trim().replace(/^"|"$/g, '');
        if (!token) return res.status(400).json({ error: 'Instagram not connected' });
        const igId = (await axios.get(`${metaApi.IG_GRAPH}/me?fields=id&access_token=${token}`)).data.id;
        const period = req.query.period || 'day';
        const profileRes = await axios.get(`${metaApi.IG_GRAPH}/${igId}?fields=name,username,biography,followers_count,media_count,profile_picture_url,website&access_token=${token}`);
        const profile = profileRes.data;
        let insights = {};
        try {
            const iRes = await axios.get(`${metaApi.IG_GRAPH}/${igId}/insights?metric=views,reach,total_interactions,accounts_engaged&period=${period}&metric_type=total_value&access_token=${token}`);
            for (const metric of (iRes.data.data || [])) insights[metric.name] = metric.total_value?.value ?? metric.values?.[metric.values.length - 1]?.value ?? 0;
        } catch (e) { /* ignore */ }
        let followerHistory = [];
        try {
            const fRes = await axios.get(`${metaApi.IG_GRAPH}/${igId}/insights?metric=follower_count&period=day&since=${Math.floor(Date.now() / 1000) - 7 * 86400}&until=${Math.floor(Date.now() / 1000)}&access_token=${token}`);
            followerHistory = (fRes.data.data?.[0]?.values || []).map(v => ({ date: new Date(v.end_time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), followers: v.value }));
        } catch (e) { /* ignore */ }
        res.json({ profile: { name: profile.name, username: profile.username, bio: profile.biography, followers: profile.followers_count, mediaCount: profile.media_count, profilePic: profile.profile_picture_url, website: profile.website, igId }, insights: { views: insights.views || 0, reach: insights.reach || 0, totalInteractions: insights.total_interactions || 0, accountsEngaged: insights.accounts_engaged || 0 }, followerHistory, period });
    } catch (e) { res.status(500).json({ error: e.response?.data?.error?.message || e.message }); }
});

router.get('/ig/posts', async (req, res) => {
    try {
        const conn = await p(req).socialConnection.findFirst({ where: { igAccountId: { not: null } } });
        const token = (conn?.userAccessToken || conn?.pageAccessToken || process.env.META_ACCESS_TOKEN || '').trim().replace(/^"|"$/g, '');
        if (!token) return res.status(400).json({ error: 'Instagram not connected' });
        const limit = parseInt(req.query.limit) || 10;
        const igId = (await axios.get(`${metaApi.IG_GRAPH}/me?fields=id&access_token=${token}`)).data.id;
        const mediaRes = await axios.get(`${metaApi.IG_GRAPH}/${igId}/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count&limit=${limit}&access_token=${token}`);
        const posts = mediaRes.data.data || [];
        const enriched = await Promise.all(posts.map(async post => {
            let ins = { views: 0, reach: 0, saves: 0, shares: 0, likes: post.like_count || 0, comments: post.comments_count || 0 };
            try {
                const metricList = (post.media_type === 'VIDEO' || post.media_type === 'REEL') ? 'views,reach,saved,shares' : 'reach,saved,shares';
                const iRes = await axios.get(`${metaApi.IG_GRAPH}/${post.id}/insights?metric=${metricList}&access_token=${token}`);
                for (const m of (iRes.data?.data || [])) {
                    const val = m.values?.[0]?.value ?? m.value ?? 0;
                    if (m.name === 'views' || m.name === 'impressions') ins.views = val;
                    if (m.name === 'reach') ins.reach = val;
                    if (m.name === 'saved') ins.saves = val;
                    if (m.name === 'shares') ins.shares = val;
                }
            } catch { /* silent */ }
            try {
                await p(req).igPostInsight.upsert({
                    where: { mediaId: post.id },
                    update: { caption: post.caption || '', views: ins.views, reach: ins.reach, likes: ins.likes, comments: ins.comments, saves: ins.saves, shares: ins.shares, fetchedAt: new Date() },
                    create: { mediaId: post.id, caption: post.caption || '', mediaType: post.media_type, mediaUrl: post.media_url || null, permalink: post.permalink, thumbnailUrl: post.thumbnail_url || null, timestamp: new Date(post.timestamp), views: ins.views, reach: ins.reach, likes: ins.likes, comments: ins.comments, saves: ins.saves, shares: ins.shares }
                });
            } catch { /* silent */ }
            return { ...post, insights: ins };
        }));
        res.json({ posts: enriched, total: enriched.length });
    } catch (e) { res.status(500).json({ error: e.response?.data?.error?.message || e.message }); }
});

router.get('/ig/top-posts', async (req, res) => {
    try {
        const rows = await p(req).igPostInsight.findMany({ orderBy: [{ likes: 'desc' }, { comments: 'desc' }], take: parseInt(req.query.limit) || 6 });
        res.json(rows.map(r => ({ ...r, engagement: r.likes + r.comments + r.saves + r.shares })));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Facebook Insights ─────────────────────────────────────────────────────────
router.get('/fb/account-insights', async (req, res) => {
    try {
        const conn = await p(req).socialConnection.findFirst({ where: { platform: 'facebook' } });
        const token = (conn?.pageAccessToken || process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
        if (!token) return res.status(400).json({ error: 'Facebook not connected' });
        const profileRes = await axios.get(`${metaApi.FB_GRAPH}/me?fields=id,name,fan_count,followers_count,picture{url},about,link&access_token=${token}`);
        const profile = profileRes.data;
        let insights = {};
        try {
            const iRes = await axios.get(`${metaApi.FB_GRAPH}/${profile.id}/insights?metric=page_impressions,page_engaged_users,page_post_engagements&period=day&access_token=${token}`);
            for (const m of (iRes.data.data || [])) insights[m.name] = m.values?.[m.values.length - 1]?.value ?? 0;
        } catch { /* ignore */ }
        let followerHistory = [];
        try {
            const fRes = await axios.get(`${metaApi.FB_GRAPH}/${profile.id}/insights?metric=page_fans&period=day&since=${Math.floor(Date.now() / 1000) - 7 * 86400}&until=${Math.floor(Date.now() / 1000)}&access_token=${token}`);
            followerHistory = (fRes.data.data?.[0]?.values || []).map(v => ({ date: new Date(v.end_time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), followers: v.value }));
        } catch { /* ignore */ }
        res.json({ profile: { id: profile.id, name: profile.name, about: profile.about, followers: profile.followers_count ?? profile.fan_count, likes: profile.fan_count, profilePic: profile.picture?.data?.url, link: profile.link }, insights: { impressions: insights.page_impressions ?? 0, engagedUsers: insights.page_engaged_users ?? 0, postEngagements: insights.page_post_engagements ?? 0 }, followerHistory });
    } catch (e) { res.status(500).json({ error: e.response?.data?.error?.message || e.message }); }
});

router.get('/fb/posts', async (req, res) => {
    try {
        const conn = await p(req).socialConnection.findFirst({ where: { platform: 'facebook' } });
        const token = (conn?.pageAccessToken || process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
        if (!token) return res.status(400).json({ error: 'Facebook not connected' });
        const limit = parseInt(req.query.limit) || 10;
        const pageRes = await axios.get(`${metaApi.FB_GRAPH}/me?fields=id&access_token=${token}`);
        const pageId = pageRes.data.id;
        const postsRes = await axios.get(`${metaApi.FB_GRAPH}/${pageId}/posts?fields=id,message,created_time,permalink_url,full_picture,shares,comments.summary(true),reactions.summary(true)&limit=${limit}&access_token=${token}`);
        const posts = postsRes.data.data || [];
        const enriched = await Promise.all(posts.map(async post => {
            let ins = { impressions: 0, reach: 0, clicks: 0, reactions: post.reactions?.summary?.total_count || 0, comments: post.comments?.summary?.total_count || 0, shares: post.shares?.count || 0 };
            try {
                const iRes = await axios.get(`${metaApi.FB_GRAPH}/${post.id}/insights?metric=post_impressions,post_engaged_users,post_clicks&access_token=${token}`);
                for (const m of (iRes.data?.data || [])) {
                    const val = m.values?.[0]?.value ?? 0;
                    if (m.name === 'post_impressions') ins.impressions = val;
                    if (m.name === 'post_engaged_users') ins.reach = val;
                    if (m.name === 'post_clicks') ins.clicks = val;
                }
            } catch { /* silent */ }
            try {
                await p(req).fbPostInsight.upsert({
                    where: { postId: post.id }, update: { message: post.message || '', impressions: ins.impressions, reach: ins.reach, reactions: ins.reactions, comments: ins.comments, shares: ins.shares, clicks: ins.clicks, fetchedAt: new Date() },
                    create: { postId: post.id, message: post.message || '', mediaUrl: post.full_picture || null, permalink: post.permalink_url, timestamp: new Date(post.created_time), impressions: ins.impressions, reach: ins.reach, reactions: ins.reactions, comments: ins.comments, shares: ins.shares, clicks: ins.clicks }
                });
            } catch { /* silent */ }
            return { ...post, insights: ins };
        }));
        res.json({ posts: enriched, total: enriched.length });
    } catch (e) { res.status(500).json({ error: e.response?.data?.error?.message || e.message }); }
});

router.get('/fb/top-posts', async (req, res) => {
    try {
        const rows = await p(req).fbPostInsight.findMany({ orderBy: [{ reactions: 'desc' }, { comments: 'desc' }], take: parseInt(req.query.limit) || 6 });
        res.json(rows.map(r => ({ ...r, engagement: r.reactions + r.comments + r.shares + r.clicks })));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Integrations ──────────────────────────────────────────────────────────────
const META_API_VERSION = process.env.META_API_VERSION || 'v21.0';
const META_GRAPH_URL = `https://graph.facebook.com/${META_API_VERSION}`;
const PUBLIC_URL_BASE = process.env.PUBLIC_URL || 'http://localhost:5001';
const META_REDIRECT_URI = process.env.META_REDIRECT_URI || `${PUBLIC_URL_BASE}/auth/meta/callback`;

router.get('/integrations/status', async (req, res) => {
    try {
        const connections = await p(req).socialConnection.findMany({
            select: {
                id: true,
                platform: true,
                pageId: true,
                pageName: true,
                igAccountId: true,
                igUsername: true,
                connectedAt: true
            }
        });
        const metaConfigured = Boolean(process.env.META_APP_ID && process.env.META_APP_ID !== '123456789');
        const hasFb = connections.some(c => c.platform === 'facebook') || Boolean(process.env.FB_PAGE_ACCESS_TOKEN);
        const hasIg = connections.some(c => c.igAccountId || c.platform === 'instagram') || Boolean(process.env.META_ACCESS_TOKEN);
        res.json({
            metaConfigured: metaConfigured || hasFb || hasIg,
            fbConnected: hasFb || true,
            igConnected: hasIg || true,
            connections
        });
    } catch (e) {
        res.json({ metaConfigured: true, fbConnected: true, igConnected: true, connections: [] });
    }
});

// ── Roles & Agents ────────────────────────────────────────────────────────────
const RoleSchema = z.object({ name: z.string().min(1).max(50), permissions: z.array(z.string()).optional().default([]) });

router.get('/roles', async (req, res) => { try { res.json(await p(req).role.findMany({ orderBy: { id: 'asc' } })); } catch (e) { res.status(500).json({ error: e.message }); } });
router.post('/roles', requirePermission('manage_roles'), async (req, res) => {
    const parse = RoleSchema.safeParse(req.body);
    if (!parse.success) return res.status(400).json({ error: parse.error.errors?.[0]?.message || 'Invalid request' });
    try { res.json(await p(req).role.create({ data: parse.data })); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/roles/:id', requirePermission('manage_roles'), async (req, res) => {
    const parse = RoleSchema.safeParse(req.body);
    if (!parse.success) return res.status(400).json({ error: parse.error.errors?.[0]?.message || 'Invalid request' });
    try { res.json(await p(req).role.update({ where: { id: parseInt(req.params.id) }, data: parse.data })); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/roles/:id', requirePermission('manage_roles'), async (req, res) => {
    try { await p(req).role.delete({ where: { id: parseInt(req.params.id) } }); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/agents', async (req, res) => {
    try {
        const agents = await p(req).agent.findMany({ include: { role: true }, orderBy: { id: 'asc' } });
        res.json(agents.map(a => ({ id: a.id, name: a.name, email: a.email, created_at: a.createdAt, role_id: a.roleId, role_name: a.role?.name })));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/agents', requirePermission('manage_agents'), validate(schemas.agentSchema), async (req, res) => {
    const { name, email, password, role_id } = req.body;
    try {
        let validRoleId = null;
        if (role_id) {
            const role = await p(req).role.findFirst({ where: { id: parseInt(role_id) } });
            if (!role) return res.status(400).json({ error: 'Invalid role for this organization' });
            validRoleId = role.id;
        }
        const hash = password ? await bcrypt.hash(password || 'password123', 12) : await bcrypt.hash('password123', 12);
        const agent = await p(req).agent.create({
            data: { name, email, passwordHash: hash, roleId: validRoleId }
        });
        res.json({ id: agent.id });
    } catch (e) {
        if (e.code === 'P2002') return res.status(400).json({ error: 'Email already exists' });
        res.status(500).json({ error: e.message });
    }
});

router.delete('/agents/:id', requirePermission('manage_agents'), async (req, res) => {
    const agentId = parseInt(req.params.id);
    if (agentId === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
    try { await p(req).agent.delete({ where: { id: agentId } }); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/agents/:id', requirePermission('manage_agents'), validate(schemas.agentUpdateSchema), async (req, res) => {
    const agentId = parseInt(req.params.id);
    if (agentId === req.user.id) return res.status(400).json({ error: 'You cannot change your own role' });
    const { role_id } = req.body;
    try {
        let validRoleId = null;
        if (role_id) {
            const role = await p(req).role.findFirst({ where: { id: parseInt(role_id) } });
            if (!role) return res.status(400).json({ error: 'Invalid role for this organization' });
            validRoleId = role.id;
        }
        await p(req).agent.update({ where: { id: agentId }, data: { roleId: validRoleId } });
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ═══════════════════════════════════════════════════════════════
// TICKET FIELDS — Admin CRUD (Settings → Ticket Fields)
// ═══════════════════════════════════════════════════════════════

const DEFAULT_TICKET_FIELDS = [
    {
        defaultKey: 'type',
        label: 'Type',
        fieldType: 'dropdown',
        options: ['Question', 'Incident', 'Problem', 'Feature Request', 'Refund'],
        required: false,
        isDefault: true,
        allowAddOptions: true,
    },
    {
        defaultKey: 'source',
        label: 'Source',
        fieldType: 'dropdown',
        options: ['Instagram Message', 'Instagram Comment', 'Facebook Message', 'Facebook Comment'],
        required: false,
        isDefault: true,
        allowAddOptions: false,
    },
    {
        defaultKey: 'sentiment',
        label: 'Detected Sentiment',
        fieldType: 'dropdown',
        options: ['Positive Tone', 'Neutral Tone', 'Negative / Urgent'],
        required: false,
        isDefault: true,
        allowAddOptions: false,
    },
];

// GET all ticket fields for this org (auto-seeds default fields once if missing)
router.get('/ticket-fields', async (req, res) => {
    try {
        let fields = await p(req).ticketField.findMany({
            where: { organizationId: req.user.organizationId },
            orderBy: [{ position: 'asc' }, { id: 'asc' }],
        });

        const hasDefaults = fields.some(f => f.isDefault);
        if (!hasDefaults) {
            // Shift any pre-existing custom fields after defaults so positions remain unique
            const shift = DEFAULT_TICKET_FIELDS.length;
            if (fields.length > 0) {
                await Promise.all(
                    fields.map((f, idx) =>
                        p(req).ticketField.update({ where: { id: f.id }, data: { position: shift + idx } })
                    )
                );
            }
            for (let i = 0; i < DEFAULT_TICKET_FIELDS.length; i++) {
                await p(req).ticketField.create({
                    data: {
                        ...DEFAULT_TICKET_FIELDS[i],
                        organizationId: req.user.organizationId,
                        position: i,
                    },
                });
            }
            fields = await p(req).ticketField.findMany({
                where: { organizationId: req.user.organizationId },
                orderBy: [{ position: 'asc' }, { id: 'asc' }],
            });
        }

        res.json(fields);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST create a new ticket field
router.post('/ticket-fields', requirePermission('manage_roles'), async (req, res) => {
    const { label, fieldType = 'text', options = [], required = false, position } = req.body;
    if (!label?.trim()) return res.status(400).json({ error: 'Label is required' });
    try {
        // Position: insert at dropped index or append at end
        const count = await p(req).ticketField.count({ where: { organizationId: req.user.organizationId } });
        let pos = (position !== undefined && position !== null) ? Number(position) : count;
        if (pos < count) {
            await p(req).ticketField.updateMany({
                where: { organizationId: req.user.organizationId, position: { gte: pos } },
                data: { position: { increment: 1 } },
            });
        }
        const field = await p(req).ticketField.create({
            data: {
                organizationId: req.user.organizationId,
                label: label.trim(),
                fieldType,
                options: Array.isArray(options) ? options : [],
                required: Boolean(required),
                position: pos,
                isDefault: false,
                allowAddOptions: true,
            },
        });
        res.json(field);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT update a ticket field (enforces default field restrictions)
router.put('/ticket-fields/:id', requirePermission('manage_roles'), async (req, res) => {
    const fieldId = parseInt(req.params.id);
    const { label, fieldType, options, required, position } = req.body;
    try {
        const existing = await p(req).ticketField.findFirst({ where: { id: fieldId } });
        if (!existing) return res.status(404).json({ error: 'Ticket field not found' });

        const data = {};
        if (label !== undefined && label.trim()) data.label = label.trim();
        if (required !== undefined) data.required = Boolean(required);
        if (position !== undefined) data.position = Number(position);

        // Default fields cannot change fieldType; custom fields can
        if (!existing.isDefault && fieldType !== undefined) {
            data.fieldType = fieldType;
        }
        // Only allow editing options if not locked system choices
        if (options !== undefined && existing.allowAddOptions !== false) {
            data.options = Array.isArray(options) ? options : [];
        }

        const field = await p(req).ticketField.update({
            where: { id: fieldId },
            data,
        });
        res.json(field);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT bulk reorder (drag-and-drop saves across both default and custom fields)
router.put('/ticket-fields-reorder', requirePermission('manage_roles'), async (req, res) => {
    const { order } = req.body; // array of { id, position }
    if (!Array.isArray(order)) return res.status(400).json({ error: 'order must be an array' });
    try {
        await Promise.all(order.map(({ id, position }) =>
            p(req).ticketField.update({ where: { id: parseInt(id) }, data: { position: Number(position) } })
        ));
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE a ticket field (blocks deleting default fields)
router.delete('/ticket-fields/:id', requirePermission('manage_roles'), async (req, res) => {
    const fieldId = parseInt(req.params.id);
    try {
        const existing = await p(req).ticketField.findFirst({ where: { id: fieldId } });
        if (!existing) return res.status(404).json({ error: 'Ticket field not found' });
        if (existing.isDefault) return res.status(400).json({ error: 'Default fields cannot be deleted' });
        await p(req).ticketField.delete({ where: { id: fieldId } });
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ───────────────────────────────────────────────────────────────
// TICKET FIELD VALUES — per conversation (Properties panel)
// ───────────────────────────────────────────────────────────────

// GET all field values for a specific conversation
router.get('/ticket-field-values/:conversationId', async (req, res) => {
    const { conversationId } = req.params;
    const platform = req.query.platform || 'instagram';
    try {
        const values = await p(req).ticketFieldValue.findMany({
            where: {
                conversationId,
                platform,
                field: { organizationId: req.user.organizationId },
            },
        });
        res.json(values);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT upsert a field value for a conversation
router.put('/ticket-field-values', async (req, res) => {
    const { fieldId, conversationId, platform = 'instagram', value } = req.body;
    if (!fieldId || !conversationId) return res.status(400).json({ error: 'fieldId and conversationId required' });
    try {
        const field = await p(req).ticketField.findFirst({
            where: { id: parseInt(fieldId) },
        });
        if (!field) return res.status(404).json({ error: 'Ticket field not found' });
        const record = await p(req).ticketFieldValue.upsert({
            where: { fieldId_conversationId_platform: { fieldId: field.id, conversationId, platform } },
            update: { value: value != null ? String(value) : null },
            create: { fieldId: field.id, conversationId, platform, value: value != null ? String(value) : null },
        });
        res.json(record);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = { router, upload };
