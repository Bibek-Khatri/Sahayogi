'use strict';
const mongoose = require('mongoose');

const { Schema } = mongoose;
const messageSchema = new Schema({
  task: { type: Schema.Types.ObjectId, ref: 'Task', required: true },
  booking: { type: Schema.Types.ObjectId, ref: 'Booking' },
  thread: { type: String, required: true }, // task + the two participant ids
  sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  receiver: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, required: true, maxlength: 1000 },
  readAt: Date,
}, { timestamps: true });

messageSchema.index({ thread: 1, createdAt: -1 });
messageSchema.index({ receiver: 1, readAt: 1 });
messageSchema.index({ sender: 1, createdAt: -1 });

module.exports = mongoose.model('Message', messageSchema);
