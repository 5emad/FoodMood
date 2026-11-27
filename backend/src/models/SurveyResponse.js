const mongoose = require('mongoose');
const crypto = require('crypto');

/**
 * Anonymous answers. Deliberately has NO user, department, session or IP fields,
 * a random (non time-ordered) _id and only a day-precision date, so a response
 * cannot be joined back to its SurveyReceipt or to a person.
 */
const surveyResponseSchema = new mongoose.Schema({
  _id: { type: String, default: () => crypto.randomUUID() },
  surveyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Survey', required: true },
  cycleKey: { type: String, required: true },
  day: { type: Date, required: true },
  answers: [{
    _id: false,
    questionId: { type: String, required: true },
    value: { type: mongoose.Schema.Types.Mixed },
  }],
  foodRatings: [{
    _id: false,
    foodId: { type: mongoose.Schema.Types.ObjectId, ref: 'Food' },
    foodName: { type: String, trim: true },
    score: { type: Number, min: 1, max: 4 },
  }],
  comment: { type: String, trim: true, maxlength: 500, default: '' },
}, { versionKey: false });

surveyResponseSchema.index({ surveyId: 1, cycleKey: 1 });
surveyResponseSchema.index({ 'foodRatings.foodId': 1 });

module.exports = mongoose.model('SurveyResponse', surveyResponseSchema);
