const mongoose = require("mongoose");

const gameHistorySchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  score: {
    type: Number,
    min: 0,
    required: true
  },
  playedAt: {
    type: Date,
    default: Date.now,
    required: true
  }
});

gameHistorySchema.index({ userId: 1, playedAt: -1 });

module.exports = mongoose.model("GameHistory", gameHistorySchema);
