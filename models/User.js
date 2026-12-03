const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  fullName: {
    type: String,
    required: true,
    trim: true,
    maxlength: 120
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: 254
  },
  passwordHash: {
    type: String,
    required: true,
    select: false
  },
  highestScore: {
    type: Number,
    min: 0,
    default: 0
  },
  totalGamesPlayed: {
    type: Number,
    min: 0,
    default: 0
  },
  authVersion: {
    type: Number,
    min: 0,
    default: 0,
    select: false
  }
}, { timestamps: true });

module.exports = mongoose.model("User", userSchema, "users");
