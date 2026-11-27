const mongoose = require('mongoose');

const ldapProfileSchema = new mongoose.Schema({
  ldapUsername: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true,
  },
  fullName: {
    type: String,
    required: true,
    trim: true,
  },
  email: {
    type: String,
    default: null,
    trim: true,
    lowercase: true,
  },
  phone: {
    type: String,
    default: null,
    trim: true,
  },
  departmentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Department',
    default: null,
  },
  department: {
    type: String,
    default: null,
    trim: true,
  },
  status: {
    type: String,
    enum: ['active', 'inactive'],
    default: 'active',
  },
  /** Set when the user chooses a local app password and leaves AD auth. */
  convertedToLocal: {
    type: Boolean,
    default: false,
  },
  role: {
    type: String,
    enum: ['user', 'admin'],
    default: 'user',
  },
  /** Panel sections an admin may use (empty/undefined = all). Superadmin ignores it. */
  adminPermissions: {
    type: [String],
    default: undefined,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

ldapProfileSchema.index({ role: 1, status: 1, fullName: 1 }, { background: true });
ldapProfileSchema.index({ departmentId: 1, status: 1 }, { background: true });
ldapProfileSchema.index({ convertedToLocal: 1, status: 1 }, { background: true });

ldapProfileSchema.pre('save', function saveTimestamp(next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('LdapProfile', ldapProfileSchema);
