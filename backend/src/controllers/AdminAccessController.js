// Superadmin: view and limit which panel sections each admin can use.
const mongoose = require('mongoose');
const User = require('../models/User');
const LdapProfile = require('../models/LdapProfile');
const { ADMIN_SECTIONS, SECTION_LABELS, normalizePermissions } = require('../helpers/AdminAccessHelper');
const { writeSecurityLog } = require('../services/SecurityLogService');

async function list(_req, res) {
  try {
    const [locals, ldaps] = await Promise.all([
      User.find({ role: 'admin' }).select('username fullName status adminPermissions').lean(),
      LdapProfile.find({ role: 'admin' }).select('ldapUsername fullName status adminPermissions').lean(),
    ]);
    const admins = [
      ...locals.map((u) => ({
        id: String(u._id), username: u.username, fullName: u.fullName || '', source: 'local',
        status: u.status, permissions: normalizePermissions(u.adminPermissions),
      })),
      ...ldaps.map((p) => ({
        id: `ldap:${p.ldapUsername}`, username: p.ldapUsername, fullName: p.fullName || '', source: 'ldap',
        status: p.status, permissions: normalizePermissions(p.adminPermissions),
      })),
    ].sort((a, b) => a.username.localeCompare(b.username));
    res.json({ success: true, data: { admins, sections: ADMIN_SECTIONS.map((key) => ({ key, label: SECTION_LABELS[key] })) } });
  } catch (err) {
    console.error('[admin-access] list', err);
    res.status(500).json({ success: false, message: 'خطا در دریافت دسترسی‌ها' });
  }
}

async function update(req, res) {
  try {
    const id = String(req.params.id || '');
    const full = req.body?.full === true;
    const perms = full ? null : normalizePermissions(req.body?.permissions);
    if (!full && !perms) {
      return res.status(400).json({ success: false, message: 'حداقل یک بخش را انتخاب کنید یا «دسترسی کامل» را بزنید' });
    }
    const value = perms || undefined;
    const ldapMatch = /^ldap:([A-Za-z0-9._-]{1,128})$/.exec(id);
    let username;
    if (ldapMatch) {
      const name = ldapMatch[1].toLowerCase();
      const doc = await LdapProfile.findOneAndUpdate(
        { ldapUsername: name, role: 'admin' },
        value ? { $set: { adminPermissions: value } } : { $unset: { adminPermissions: 1 } },
        { new: true },
      );
      if (!doc) return res.status(404).json({ success: false, message: 'مدیر یافت نشد' });
      username = name;
    } else {
      if (!mongoose.isValidObjectId(id)) return res.status(404).json({ success: false, message: 'مدیر یافت نشد' });
      const doc = await User.findOneAndUpdate(
        { _id: id, role: 'admin' },
        value ? { $set: { adminPermissions: value } } : { $unset: { adminPermissions: 1 } },
        { new: true },
      );
      if (!doc) return res.status(404).json({ success: false, message: 'مدیر یافت نشد' });
      username = doc.username;
    }
    await writeSecurityLog(req, 'user_updated', null, 'Admin section permissions changed', {
      actorId: req.user.id, username, permissions: perms || 'all',
    }).catch(() => {});
    res.json({ success: true, message: 'دسترسی مدیر بروزرسانی شد', data: { permissions: perms } });
  } catch (err) {
    console.error('[admin-access] update', err);
    res.status(500).json({ success: false, message: 'خطا در ذخیره دسترسی' });
  }
}

module.exports = { list, update };
