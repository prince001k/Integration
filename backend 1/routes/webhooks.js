'use strict';
/**
 * routes/webhooks.js
 * Facebook + Instagram webhooks.
 * MULTI-TENANT: Routes each incoming message to the correct org via SocialConnection lookup.
 */
const router = require('express').Router();
const crypto = require('crypto');
const prisma = require('../lib/prisma');
const metaApi = require('../services/metaApi');

const FB_VERIFY_TOKEN = process.env.FB_VERIFY_TOKEN || 'Facebook@123';
const IG_VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'instagram_verify_123';

function verifyMetaSignature(req) {
    const appSecret = process.env.META_APP_SECRET;
    // Only enforce if META_APP_SECRET is configured with a real secret and signature header is present
    if (!appSecret || appSecret === 'your_app_secret_here' || !req.rawBody) return true;
    const signature = req.headers['x-hub-signature-256'];
    if (!signature) return process.env.NODE_ENV !== 'production';
    const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(req.rawBody).digest('hex');
    try {
        return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
    } catch {
        return false;
    }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function upsertUser(userId, name, profilePic, organizationId) {
    await prisma.user.upsert({
        where: { id: userId.toString() },
        update: { name, profilePic: profilePic || undefined, lastMessageAt: new Date(), ...(organizationId ? { organizationId } : {}) },
        create: { id: userId.toString(), name, profilePic: profilePic || null, lastMessageAt: new Date(), organizationId }
    });
}

async function upsertFbUser(userId, name, profilePic, organizationId) {
    await prisma.fbUser.upsert({
        where: { id: userId.toString() },
        update: { name, profilePic: profilePic || undefined, lastMessageAt: new Date(), ...(organizationId ? { organizationId } : {}) },
        create: { id: userId.toString(), name, profilePic: profilePic || null, lastMessageAt: new Date(), organizationId }
    });
}

async function detectSentiment(text) {
    if (!text?.trim()) return 'neutral';
    const lower = text.toLowerCase();
    const pos = ['thank', 'great', 'awesome', 'love', 'good'].filter(w => lower.includes(w)).length;
    const neg = ['bad', 'terrible', 'awful', 'hate', 'worst'].filter(w => lower.includes(w)).length;
    if (neg > pos) return 'negative';
    if (pos > neg) return 'positive';
    return 'neutral';
}

async function updateSentiment(userId, platform, text) {
    const sentiment = await detectSentiment(text);
    if (platform === 'facebook') {
        await prisma.fbUser.update({ where: { id: userId }, data: { sentiment, lastCustomerMsgAt: new Date() } });
    } else {
        await prisma.user.update({ where: { id: userId }, data: { sentiment, lastCustomerMsgAt: new Date() } });
    }
}

/** Find org by the FB page ID or IG account ID in the incoming webhook entry */
async function resolveOrgFromEntry(entryId) {
    const connection = await prisma.socialConnection.findFirst({
        where: { OR: [{ pageId: entryId }, { igAccountId: entryId }] }
    });
    if (connection) return connection;
    // Fallback if no integration was performed — pick the active workspace (newest org) and env tokens
    const defaultOrg = await prisma.organization.findFirst({ orderBy: { id: 'desc' } });
    if (!defaultOrg) return null;
    return {
        organizationId: defaultOrg.id,
        pageAccessToken: process.env.FB_PAGE_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || '',
        userAccessToken: process.env.META_ACCESS_TOKEN || ''
    };
}

// ── Facebook Webhook ──────────────────────────────────────────────────────────

module.exports = function webhookRoutes(io) {
    router.get('/fb/webhook', (req, res) => {
        const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
        if (mode === 'subscribe' && token === FB_VERIFY_TOKEN) {
            console.log('[FB] Webhook verified.');
            return res.status(200).send(challenge);
        }
        res.sendStatus(403);
    });

    router.post('/fb/webhook', async (req, res) => {
        if (!verifyMetaSignature(req)) return res.sendStatus(403);
        const body = req.body;
        if (body.object !== 'page') return res.sendStatus(404);
        res.status(200).send('EVENT_RECEIVED'); // Respond immediately to Meta

        try {
            for (const entry of body.entry || []) {
                const conn = await resolveOrgFromEntry(entry.id);
                if (!conn) { console.log('[FB Webhook] Unknown page:', entry.id); continue; }
                const { organizationId, pageAccessToken } = conn;

                for (const event of entry.messaging || []) {
                    const senderId = event.sender?.id;
                    if (!event.message || event.message.is_echo || !senderId) continue;
                    const profile = await metaApi.getFacebookUserProfile(senderId, pageAccessToken);
                    await upsertFbUser(senderId, profile.name, profile.profilePic, organizationId);

                    let messageText = event.message.text || '';
                    // Handle media attachments (image, video, audio, file)
                    if (!messageText && event.message.attachments?.length) {
                        const att = event.message.attachments[0];
                        const attUrl = att.payload?.url || '';
                        messageText = `[${att.type}] ${attUrl}`;
                    }
                    if (!messageText) continue;

                    await prisma.fbMessage.create({ data: { userId: senderId.toString(), text: messageText, sender: 'customer', organizationId } });
                    await updateSentiment(senderId, 'facebook', messageText);
                    io.emit('fb_new_message', { senderId: senderId.toString(), name: profile.name, text: messageText, organizationId });
                }

                for (const change of entry.changes || []) {
                    if (change.field !== 'feed' && change.field !== 'videos' && change.field !== 'mention') continue;
                    const val = change.value;
                    if (!val) continue;

                    // 1) Explicit Facebook Page mention webhook (post caption OR comment on another post/reel)
                    if (change.field === 'mention') {
                        console.log('[FB Webhook] Mention event received:', JSON.stringify(val));
                        if (val.verb === 'remove') continue;

                        const isCommentMention = Boolean(val.comment_id) || val.item === 'comment';
                        const postId = val.post_id || val.video_id || val.id || null;
                        const commentId = val.comment_id ? String(val.comment_id) : null;
                        let authorId = val.from?.id ? String(val.from.id) : (val.sender_id ? String(val.sender_id) : null);
                        let authorName = val.from?.name || val.sender_name || 'Facebook User';
                        let authorAvatar = null;
                        let mentionText = val.message || null;
                        let postCaption = isCommentMention ? null : (val.message || null);
                        let postAuthor = isCommentMention ? null : authorName;
                        let postMediaUrl = val.link || val.photo || null;
                        let postMediaType = val.video_id ? 'VIDEO' : 'POST';
                        let postPermalink = val.permalink_url || (postId ? `https://www.facebook.com/${postId}` : null);

                        // Enrich missing fields from Graph API when permissions allow
                        if (pageAccessToken) {
                            if (isCommentMention && commentId) {
                                try {
                                    const cRes = await fetch(`${metaApi.FB_GRAPH}/${encodeURIComponent(commentId)}?fields=id,message,created_time,permalink_url,from{id,name,picture{url}}&access_token=${encodeURIComponent(pageAccessToken)}`);
                                    const cData = await cRes.json();
                                    if (cData && !cData.error) {
                                        mentionText = cData.message || mentionText;
                                        authorId = cData.from?.id ? String(cData.from.id) : authorId;
                                        authorName = cData.from?.name || authorName;
                                        authorAvatar = cData.from?.picture?.data?.url || authorAvatar;
                                        postPermalink = cData.permalink_url || postPermalink;
                                    }
                                } catch { /* third-party comment lookup may be restricted by Meta privacy */ }
                            }
                            if (postId) {
                                try {
                                    const pRes = await fetch(`${metaApi.FB_GRAPH}/${encodeURIComponent(postId)}?fields=id,message,permalink_url,full_picture,from{id,name,picture{url}}&access_token=${encodeURIComponent(pageAccessToken)}`);
                                    const pData = await pRes.json();
                                    if (pData && !pData.error) {
                                        postCaption = pData.message || postCaption;
                                        postAuthor = pData.from?.name || postAuthor;
                                        postMediaUrl = pData.full_picture || postMediaUrl;
                                        postPermalink = pData.permalink_url || postPermalink;
                                        if (!isCommentMention) {
                                            mentionText = pData.message || mentionText;
                                            authorId = pData.from?.id ? String(pData.from.id) : authorId;
                                            authorName = pData.from?.name || authorName;
                                            authorAvatar = pData.from?.picture?.data?.url || authorAvatar;
                                        }
                                    }
                                } catch { /* third-party post lookup may be restricted by Meta privacy */ }
                            }
                        }

                        // OpenGraph HTML fallback for public third-party posts/reels when Graph API blocks read access
                        if ((!postMediaUrl || !postCaption || !postAuthor) && (postPermalink || postId)) {
                            const og = await metaApi.fetchFacebookPostOpenGraph(postPermalink || postId);
                            postMediaUrl = postMediaUrl || og.postMediaUrl || null;
                            postCaption = postCaption || og.postCaption || null;
                            postAuthor = postAuthor || og.postAuthor || null;
                            postPermalink = og.postPermalink || postPermalink;
                            postMediaType = og.postMediaType || postMediaType;
                            if (!isCommentMention && !mentionText && og.postCaption) {
                                mentionText = og.postCaption;
                            }
                        }

                        // Skip self-mentions by the page itself
                        if (authorId && String(authorId) === String(entry.id)) continue;

                        const extId = isCommentMention
                            ? `fb_comm_${commentId || `${postId || Date.now()}_${val.created_time || Date.now()}`}`
                            : `fb_post_${postId || Date.now()}`;
                        const fallbackText = isCommentMention
                            ? 'Mentioned your Facebook Page in a comment'
                            : 'Mentioned your Facebook Page in a post';

                        try {
                            const mention = await prisma.mention.upsert({
                                where: { externalId: extId },
                                update: {
                                    authorId,
                                    authorName,
                                    ...(authorAvatar ? { authorAvatar } : {}),
                                    text: mentionText || fallbackText,
                                    postCaption,
                                    postAuthor,
                                    postMediaUrl,
                                    postMediaType,
                                    postPermalink
                                },
                                create: {
                                    organizationId,
                                    externalId: extId,
                                    platform: 'facebook',
                                    mentionType: isCommentMention ? 'post_comment' : 'post_caption',
                                    authorId,
                                    authorName,
                                    authorAvatar,
                                    text: mentionText || fallbackText,
                                    postId: postId ? String(postId) : null,
                                    postCaption,
                                    postAuthor,
                                    postMediaUrl,
                                    postMediaType,
                                    postPermalink,
                                    timestamp: val.created_time ? new Date(Number(val.created_time) * 1000) : new Date()
                                }
                            });
                            io.emit('new_mention', mention);
                        } catch (e) { console.error('[FB Mention Error]:', e.message); }

                        if (isCommentMention && (mentionText || commentId)) {
                            const commentData = {
                                organizationId,
                                commentId,
                                videoId: postId ? String(postId) : null,
                                fromId: authorId,
                                fromName: authorName,
                                message: mentionText || fallbackText,
                                createdTime: BigInt(val.created_time || Math.floor(Date.now() / 1000))
                            };
                            try {
                                if (commentData.commentId) {
                                    await prisma.fbVideoComment.upsert({ where: { commentId: commentData.commentId }, update: {}, create: commentData });
                                }
                            } catch (e) { console.error('[FB] Mention Comment DB error:', e.message); }
                        }
                        continue;
                    }

                    // 2) Feed post by someone else on the Page (tagged/visitor post)
                    if (change.field === 'feed' && ['post', 'status', 'photo', 'video', 'share'].includes(val.item) && val.verb === 'add' && val.from?.id && String(val.from.id) !== String(entry.id)) {
                        const postId = val.post_id || val.id || `${Date.now()}`;
                        const authorName = val.from?.name || val.sender_name || 'Facebook User';
                        const permalink = val.permalink_url || (val.post_id ? `https://www.facebook.com/${val.post_id}` : null);
                        try {
                            const mention = await prisma.mention.upsert({
                                where: { externalId: `fb_post_${postId}` },
                                update: { text: val.message || null, postCaption: val.message || null, postPermalink: permalink },
                                create: {
                                    organizationId,
                                    externalId: `fb_post_${postId}`,
                                    platform: 'facebook',
                                    mentionType: 'post_caption',
                                    authorId: val.from?.id ? String(val.from.id) : null,
                                    authorName,
                                    text: val.message || null,
                                    postId: String(postId),
                                    postCaption: val.message || null,
                                    postAuthor: authorName,
                                    postMediaUrl: val.link || val.photo || null,
                                    postPermalink: permalink,
                                    timestamp: val.created_time ? new Date(Number(val.created_time) * 1000) : new Date()
                                }
                            });
                            io.emit('new_mention', mention);
                        } catch (e) { console.error('[FB Mention Post Error]:', e.message); }
                    }

                    // 3) Comment on Page post/video
                    if (!(val.item === 'comment' || val.verb === 'add' || val.comment_id) || !val.message) continue;
                    const commentData = {
                        organizationId,
                        commentId: val.comment_id || val.id || null,
                        videoId: val.video_id || val.post_id || null,
                        fromId: val.from?.id || val.sender_id || null,
                        fromName: val.from?.name || val.sender_name || 'Unknown',
                        message: val.message,
                        createdTime: BigInt(val.created_time || Math.floor(Date.now() / 1000))
                    };
                    try {
                        if (commentData.commentId) {
                            await prisma.fbVideoComment.upsert({ where: { commentId: commentData.commentId }, update: {}, create: commentData });
                        } else {
                            await prisma.fbVideoComment.create({ data: commentData });
                        }
                    } catch (e) { console.error('[FB] Comment DB error:', e.message); }
                    io.emit('fb_new_comment', { ...commentData, createdTime: commentData.createdTime.toString(), timestamp: new Date().toISOString() });
                }
            }
        } catch (e) { console.error('[FB Webhook] Error:', e); }
    });

    // ── Instagram Webhook ──────────────────────────────────────────────────────

    router.get('/webhook', (req, res) => {
        const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
        if (mode === 'subscribe' && token === IG_VERIFY_TOKEN) {
            console.log('[IG] Webhook verified.');
            return res.status(200).send(challenge);
        }
        res.sendStatus(403);
    });

    router.post('/webhook', async (req, res) => {
        if (!verifyMetaSignature(req)) return res.sendStatus(403);
        const body = req.body;
        if (body.object !== 'instagram' && body.object !== 'page') return res.sendStatus(404);
        res.status(200).send('EVENT_RECEIVED'); // Respond immediately

        try {
            for (const entry of body.entry || []) {
                const conn = await resolveOrgFromEntry(entry.id);
                if (!conn) { console.log('[IG Webhook] Unknown account:', entry.id); continue; }
                const { organizationId, userAccessToken, pageAccessToken } = conn;
                const igToken = userAccessToken || pageAccessToken;

                for (const messagingItem of entry.messaging || []) {
                    const senderId = messagingItem.sender?.id;
                    if (messagingItem.message && !messagingItem.message.is_echo && senderId) {
                        let text = messagingItem.message.text || '';
                        // Handle media attachments (images, videos, audio, story_mention sent by user)
                        if (!text && messagingItem.message.attachments?.length) {
                            const att = messagingItem.message.attachments[0];
                            const attUrl = att.payload?.url || '';
                            if (att.type === 'template' && !attUrl) continue; // Ignore empty DM system template cards (real comment mentions arrive via field === 'mentions')
                            text = `[${att.type}] ${attUrl}`;

                            // If someone @mentioned you in their Instagram Story
                            if (att.type === 'story_mention') {
                                try {
                                    const profile = await metaApi.getInstagramUserProfile(senderId, igToken);
                                    const extId = `ig_story_${messagingItem.message.mid || Date.now()}`;
                                    const mention = await prisma.mention.upsert({
                                        where: { externalId: extId },
                                        update: { postMediaUrl: attUrl || null },
                                        create: {
                                            organizationId,
                                            externalId: extId,
                                            platform: 'instagram',
                                            mentionType: 'post_caption',
                                            authorId: String(senderId),
                                            authorName: profile.name || 'Instagram User',
                                            authorAvatar: profile.profilePic || null,
                                            text: 'Mentioned @mr_prince_cutz in their Instagram Story',
                                            postCaption: 'Instagram Story Mention',
                                            postAuthor: profile.name || 'Instagram User',
                                            postMediaUrl: attUrl || null,
                                            postMediaType: 'STORY',
                                            timestamp: new Date()
                                        }
                                    });
                                    io.emit('new_mention', mention);
                                } catch (e) { console.error('[IG Story Mention Error]:', e.message); }
                            }
                        }
                        if (!text) continue;
                        const profile = await metaApi.getInstagramUserProfile(senderId, igToken);
                        await upsertUser(senderId, profile.name, profile.profilePic, organizationId);
                        await prisma.message.create({ data: { userId: senderId.toString(), text, sender: 'customer', organizationId } });
                        updateSentiment(senderId.toString(), 'instagram', text).catch(() => { });
                        io.emit('new_message', { userId: senderId.toString(), name: profile.name, text, organizationId });
                    } else if (messagingItem.reaction?.reaction && senderId) {
                        const reaction = messagingItem.reaction.reaction;
                        const profile = await metaApi.getInstagramUserProfile(senderId, igToken);
                        await upsertUser(senderId, profile.name, profile.profilePic, organizationId);
                        await prisma.message.create({ data: { userId: senderId.toString(), text: `[Reacted to message]: ${reaction}`, sender: 'customer', organizationId } });
                        io.emit('new_message', { userId: senderId.toString(), name: profile.name, text: `[Reacted to message]: ${reaction}`, organizationId });
                    }
                }

                for (const change of entry.changes || []) {
                    if (change.field === 'comments') {
                        const cv = change.value;
                        if (!cv?.from) continue;
                        const senderId = cv.from.id;
                        let text = `[Comment]: ${cv.text || 'Media interaction'}`;
                        let mediaData = null;
                        if (cv.media?.id) {
                            mediaData = await metaApi.getInstagramMediaDetails(cv.media.id, igToken);
                            if (mediaData?.permalink) {
                                const imageUrl = mediaData.thumbnail_url || mediaData.media_url || '';
                                text += ` |||LINK|||${mediaData.permalink}|||IMAGE|||${imageUrl}`;
                            }
                        }
                        const profile = await metaApi.getInstagramUserProfile(senderId, igToken);
                        const userName = cv.from.username || profile.name;
                        if (profile.profilePic) text += `|||AVATAR|||${profile.profilePic}`;
                        await upsertUser(senderId, userName, profile.profilePic, organizationId);
                        await prisma.message.create({ data: { userId: senderId.toString(), text, sender: 'customer', organizationId } });
                        updateSentiment(senderId.toString(), 'instagram', cv.text || '').catch(() => { });
                        io.emit('new_message', { userId: senderId.toString(), name: userName, text, organizationId });
                    } else if (change.field === 'mentions') {
                        // Fired when someone @mentions you in THEIR post caption OR in a comment on SOMEONE ELSE'S post
                        const mv = change.value;
                        console.log('[IG Webhook] Mentions event received:', JSON.stringify(mv));
                        if (!mv) continue;
                        const isCommentMention = Boolean(mv.comment_id);
                        const mediaId = mv.media_id ? String(mv.media_id) : null;
                        const commentId = mv.comment_id ? String(mv.comment_id) : null;

                        let authorName = mv.username || 'Instagram User';
                        let authorUsername = mv.username || null;
                        let authorId = mv.sender_id ? String(mv.sender_id) : null;
                        let authorAvatar = null;
                        let mentionText = mv.text || null;
                        let postCaption = null;
                        let postAuthor = null;
                        let postMediaUrl = null;
                        let postMediaType = mv.media_type || null;
                        let postPermalink = null;
                        let isOwnPost = false;

                        try {
                            const mentionToken = (process.env.IG_UNIFIED_ACCESS_TOKEN || igToken || '').trim().replace(/^"|"$/g, '');
                            const graphBase = mentionToken?.startsWith('EAA') ? metaApi.FB_GRAPH : metaApi.IG_GRAPH;
                            const targetIgId = mentionToken?.startsWith('EAA') ? (entry.id && entry.id !== '0' ? entry.id : '17841459229836623') : 'me';
                            const meRes = await fetch(`${graphBase}/${targetIgId}?fields=id,username&access_token=${encodeURIComponent(mentionToken)}`);
                            const meData = await meRes.json();
                            const myUsername = (meData?.username || '').toLowerCase();
                            const lookupId = meData?.id || (entry.id && entry.id !== '0' ? entry.id : '17841459229836623');
                            if (lookupId) {
                                if (isCommentMention && commentId) {
                                    const mcUrl = `${graphBase}/${lookupId}?fields=mentioned_comment.comment_id(${commentId}){id,text,timestamp,username,from{id,username},media{id,caption,media_type,media_url,thumbnail_url,permalink,username}}&access_token=${encodeURIComponent(mentionToken)}`;
                                    const mcData = await (await fetch(mcUrl)).json();
                                    let mc = mcData?.mentioned_comment;
                                    // Fallback for Instagram Login / Unified Login where commentId is a direct node
                                    if (!mc) {
                                        const directComm = await (await fetch(`${graphBase}/${commentId}?fields=id,text,timestamp,username,from{id,username},media{id,caption,media_type,media_url,thumbnail_url,permalink,username}&access_token=${encodeURIComponent(mentionToken)}`)).json();
                                        if (directComm && !directComm.error) mc = directComm;
                                    }
                                    if (mc) {
                                        if (myUsername && (mc.media?.username || '').toLowerCase() === myUsername) {
                                            isOwnPost = true;
                                        }
                                        mentionText = mc.text || mentionText;
                                        authorUsername = mc.username || mc.from?.username || authorUsername;
                                        authorName = authorUsername || authorName;
                                        authorId = mc.from?.id || authorId;
                                        postCaption = mc.media?.caption || null;
                                        postAuthor = mc.media?.username ? `@${mc.media.username}` : null;
                                        postMediaUrl = mc.media?.thumbnail_url || mc.media?.media_url || null;
                                        postMediaType = mc.media?.media_type || postMediaType;
                                        postPermalink = mc.media?.permalink || null;
                                    }
                                } else if (mediaId) {
                                    const mmUrl = `${graphBase}/${lookupId}?fields=mentioned_media.media_id(${mediaId}){id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,username,owner{id,username,name,profile_picture_url}}&access_token=${encodeURIComponent(mentionToken)}`;
                                    const mmData = await (await fetch(mmUrl)).json();
                                    let mm = mmData?.mentioned_media;
                                    // Fallback for Instagram Login / Unified Login where mediaId is a direct node
                                    if (!mm) {
                                        const directMedia = await (await fetch(`${graphBase}/${mediaId}?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,username,owner{id,username,name,profile_picture_url}&access_token=${encodeURIComponent(mentionToken)}`)).json();
                                        if (directMedia && !directMedia.error) mm = directMedia;
                                    }
                                    if (mm) {
                                        const ownerUser = (mm.username || mm.owner?.username || '').toLowerCase();
                                        if (myUsername && ownerUser === myUsername) {
                                            isOwnPost = true;
                                        }
                                        mentionText = mm.caption || mentionText;
                                        postCaption = mm.caption || null;
                                        authorUsername = mm.username || mm.owner?.username || authorUsername;
                                        authorName = mm.owner?.name || authorUsername || authorName;
                                        authorId = mm.owner?.id || authorId;
                                        authorAvatar = mm.owner?.profile_picture_url || null;
                                        postAuthor = authorUsername ? `@${authorUsername}` : authorName;
                                        postMediaUrl = mm.thumbnail_url || mm.media_url || null;
                                        postMediaType = mm.media_type || postMediaType;
                                        postPermalink = mm.permalink || null;
                                    }
                                }
                            }
                            // Enrich commenter display name & profile picture from public Instagram profile / existing users
                            if (authorUsername && !authorAvatar) {
                                try {
                                    const profRes = await fetch(`https://www.instagram.com/${encodeURIComponent(authorUsername.replace(/^@/, ''))}/`, {
                                        headers: { 'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' }
                                    });
                                    const html = await profRes.text();
                                    const ogImg = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g, '&');
                                    const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g, '&');
                                    if (ogImg) authorAvatar = ogImg;
                                    if (ogTitle) {
                                        const cleanName = ogTitle.split('(')[0].replace(/&#\d+;|&#x[0-9a-f]+;/gi, '').trim();
                                        if (cleanName) authorName = cleanName;
                                    }
                                } catch { /* ignore profile fetch errors */ }
                            }
                            // Fallback: if postMediaUrl is still empty but we have postPermalink, extract og:image from permalink
                            if (!postMediaUrl && postPermalink) {
                                try {
                                    const postRes = await fetch(postPermalink, {
                                        headers: { 'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' }
                                    });
                                    const postHtml = await postRes.text();
                                    const postOgImg = postHtml.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g, '&');
                                    if (postOgImg) postMediaUrl = postOgImg;
                                } catch { /* ignore permalink og:image errors */ }
                            }
                        } catch (e) { console.error('[IG Mention API Lookup]:', e.message); }

                        if (isOwnPost) continue; // Ignore mentions on your own post

                        const extId = isCommentMention ? `ig_comm_${commentId}` : `ig_post_${mediaId || Date.now()}`;
                        try {
                            const mention = await prisma.mention.upsert({
                                where: { externalId: extId },
                                update: {
                                    authorName,
                                    authorUsername,
                                    authorAvatar,
                                    text: mentionText,
                                    postCaption,
                                    postAuthor,
                                    postPermalink,
                                    postMediaUrl
                                },
                                create: {
                                    organizationId,
                                    externalId: extId,
                                    platform: 'instagram',
                                    mentionType: isCommentMention ? 'post_comment' : 'post_caption',
                                    authorId,
                                    authorName,
                                    authorUsername,
                                    authorAvatar,
                                    text: mentionText || (isCommentMention ? 'Mentioned you in a comment' : 'Mentioned you in their post caption'),
                                    postId: mediaId,
                                    postCaption,
                                    postAuthor,
                                    postMediaUrl,
                                    postMediaType,
                                    postPermalink,
                                    timestamp: new Date()
                                }
                            });
                            io.emit('new_mention', mention);
                        } catch (e) { console.error('[IG Mention Upsert]:', e.message); }
                    }
                }
            }
        } catch (e) { console.error('[IG Webhook] Error:', e); }
    });

    return router;
};
