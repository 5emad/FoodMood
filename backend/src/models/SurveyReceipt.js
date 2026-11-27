const mongoose = require('mongoose');
const crypto = require('crypto');

/**
 * "This person already answered / skipped this cycle" — keyed by an HMAC of the
 * voter identity, never the identity itself. Holds no link to the answers.
 */
const surveyReceiptSchema = new mongoose.Schema({
  _id: { type: String, default: () => crypto.randomUUID() },
  surveyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Survey', required: true },
  cycleKey: { type: String, required: true },
  voterHash: { type: String, required: true },
  status: { type: String, enum: ['answered', 'skipped'], required: true },
  day: { type: Date, required: true },
}, { versionKey: false });

surveyReceiptSchema.index({ surveyId: 1, cycleKey: 1, voterHash: 1 }, { unique: true });
surveyReceiptSchema.index({ day: 1 }, { expireAfterSeconds: 400 * 86400 });

module.exports = mongoose.model('SurveyReceipt', surveyReceiptSchema);
