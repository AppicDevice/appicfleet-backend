import { Schema, model } from 'mongoose'

const themePreferenceSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    theme: { type: String, required: true, enum: ['system', 'light', 'dark'], default: 'system' },
    density: { type: String, enum: ['comfortable', 'compact'], default: 'comfortable' },
  },
  { timestamps: true, collection: 'theme_preferences' },
)

export const ThemePreference = model('ThemePreference', themePreferenceSchema)
