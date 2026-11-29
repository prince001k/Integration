'use strict';
/**
 * middleware/auth.js
 * Auth middleware + Prisma Row-Level Security (multi-tenant isolation)
 */
const jwt    = require('jsonwebtoken');
const prisma = require('../lib/prisma');

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret';

/** Injects req.user and req.prisma (org-scoped) onto every authenticated request */
async function authenticateToken(req, res, next) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return res.status(401).json({ error: 'No token' });
    try {
        const decoded = jwt.verify(auth.slice(7), JWT_SECRET);
        const agent = await prisma.agent.findUnique({
            where: { id: decoded.id },
            include: { role: true }
        });
        if (!agent || !agent.organizationId) return res.status(401).json({ error: 'Agent or organization not found' });
        req.user = agent;

        // Prisma RLS: every query on orgModels is silently scoped to agent's organization
        req.prisma = prisma.$extends({
            query: {
                $allModels: {
                    async $allOperations({ model, operation, args, query }) {
                        const orgModels = [
                            'Role', 'Agent', 'SocialConnection',
                            'User', 'Message', 'FbUser', 'FbMessage', 'FbVideoComment',
                            'SocialMetric', 'QuickReply', 'ScheduledPost',
                            'IgPostInsight', 'FbPostInsight', 'Mention', 'TicketField'
                        ];
                        if (!orgModels.includes(model)) return query(args);

                        args = args || {};
                        if (operation === 'findUnique' || operation === 'findUniqueOrThrow') {
                            const result = await query(args);
                            if (result && result.organizationId != null && result.organizationId !== agent.organizationId) {
                                return null;
                            }
                            return result;
                        }
                        if (['findFirst','findFirstOrThrow','findMany','update','updateMany','delete','deleteMany','count','aggregate','groupBy'].includes(operation)) {
                            args.where = { ...args.where, organizationId: agent.organizationId };
                        }
                        if (['create','createMany'].includes(operation)) {
                            if (Array.isArray(args.data)) args.data.forEach(d => { d.organizationId = agent.organizationId; });
                            else if (args.data)           args.data.organizationId = agent.organizationId;
                        }
                        if (operation === 'upsert') {
                            if (args.create) args.create.organizationId = agent.organizationId;
                            if (args.update) args.update.organizationId = agent.organizationId;
                        }
                        return query(args);
                    }
                }
            }
        });
        next();
    } catch(e) {
        res.status(401).json({ error: 'Invalid or expired token' });
    }
}

/** Check if the authenticated user has a specific permission (or is Admin) */
function requirePermission(permission) {
    return (req, res, next) => {
        const roleName = req.user?.role?.name?.toLowerCase();
        const perms = Array.isArray(req.user?.role?.permissions) ? req.user.role.permissions : [];
        if (roleName === 'admin' || perms.includes(permission)) {
            return next();
        }
        return res.status(403).json({ error: `Permission "${permission}" required` });
    };
}

/** Require Admin role for sensitive operations */
function requireAdmin(req, res, next) {
    const roleName = req.user?.role?.name?.toLowerCase();
    const perms = Array.isArray(req.user?.role?.permissions) ? req.user.role.permissions : [];
    if (roleName === 'admin' || perms.includes('manage_roles') || perms.includes('manage_agents')) {
        return next();
    }
    return res.status(403).json({ error: 'Admin access required' });
}

module.exports = { authenticateToken, requireAdmin, requirePermission };
