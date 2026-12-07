import { Schema, model } from 'mongoose'

const moduleRegistrySchema = new Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 16, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phase: { type: String, required: true, trim: true, maxlength: 80 },
    status: {
      type: String,
      required: true,
      enum: ['planned', 'partial', 'ready', 'deferred'],
      default: 'planned',
    },
    stackNote: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: true, collection: 'module_registry' },
)

export const ModuleRegistry = model('ModuleRegistry', moduleRegistrySchema)
