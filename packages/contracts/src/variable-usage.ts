import {
  MAX_VARIABLE_NOTE_LENGTH,
  MAX_VARIABLE_PATH_LENGTH,
  MAX_VARIABLE_USAGE_ENTRIES,
  normalizeVariablePath,
  VARIABLE_ACCESS_MODES,
  VARIABLE_SCOPES,
  VARIABLE_SOURCES,
  variableEntryKey,
} from "@workshop/domain";
import { z } from "zod";

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const variableScopeSchema = z.enum(VARIABLE_SCOPES);
export const variableAccessSchema = z.enum(VARIABLE_ACCESS_MODES);
export const variableSourceSchema = z.enum(VARIABLE_SOURCES);

export const variableUsageEntrySchema = z
  .object({
    scope: variableScopeSchema.default("stat_data"),
    path: z
      .string()
      .trim()
      .min(1, "变量路径不能为空")
      .max(MAX_VARIABLE_PATH_LENGTH, `变量路径不能超过 ${MAX_VARIABLE_PATH_LENGTH} 个字符`)
      .refine((value) => !CONTROL_CHARACTERS.test(value), "变量路径包含无效字符"),
    access: variableAccessSchema,
    source: variableSourceSchema.default("manual"),
    note: z
      .string()
      .trim()
      .max(MAX_VARIABLE_NOTE_LENGTH, `变量说明不能超过 ${MAX_VARIABLE_NOTE_LENGTH} 个字符`)
      .refine((value) => !CONTROL_CHARACTERS.test(value), "变量说明包含无效字符")
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const normalized = normalizeVariablePath(value.path, value.scope);
    if (!normalized) {
      ctx.addIssue({ code: "custom", path: ["path"], message: "变量路径无效" });
    }
  })
  .transform(({ note, ...rest }) => ({
    ...rest,
    path: normalizeVariablePath(rest.path, rest.scope),
    ...(note && note.length > 0 ? { note } : {}),
  }));

export const variableUsageSchema = z
  .object({
    schemaVersion: z.literal(1),
    entries: z.array(variableUsageEntrySchema).max(MAX_VARIABLE_USAGE_ENTRIES),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (let index = 0; index < value.entries.length; index += 1) {
      const entry = value.entries[index]!;
      const key = variableEntryKey(entry);
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index, "path"],
          message: `存在重复的变量声明：${entry.path}`,
        });
      }
      seen.add(key);
    }
  });

export type VariableUsageContract = z.infer<typeof variableUsageSchema>;
