const mongoose = require('mongoose');

/**
 * Optional, anonymous survey shown to users after login.
 * kind 'food'   → users rate foods they actually ordered (4-point scale)
 * kind 'general'→ custom questions
 * period        → one answer per user per week / Jalali month / ever ('once')
 */
const questionSchema = new mongoose.Schema({
  text: { type: String, required: true, trim: true, maxlength: 200 },
  type: { type: String, enum: ['rating4', 'choice', 'text'], default: 'rating4' },
  options: [{ type: String, trim: true, maxlength: 80 }],
  required: { type: Boolean, default: false },
}, { _id: true });

const surveySchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 400, default: '' },
  kind: { type: String, enum: ['general', 'food'], default: 'general' },
  period: { type: String, enum: ['weekly', 'monthly', 'once'], default: 'weekly' },
  questions: { type: [questionSchema], default: [] },
  maxFoods: { type: Number, min: 1, max: 12, default: 6 },
  audience: { type: String, enum: ['all', 'department'], default: 'all' },
  departmentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Department' }],
  includeGuests: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true },
  startsAt: { type: Date, default: null },
  endsAt: { type: Date, default: null },
  createdBy: { type: String, default: null },
}, { timestamps: true });

surveySchema.index({ isActive: 1, startsAt: 1, endsAt: 1 });

module.exports = mongoose.model('Survey', surveySchema);
