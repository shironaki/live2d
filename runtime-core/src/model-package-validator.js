function isSafeRelativePath(value, expectedSuffix) {
  if (typeof value !== "string" || !value.trim() || value.includes("\\")) return false;
  if (value.startsWith("/")) return false;
  const segments = value.split("/");
  if (segments.some((part) => !part || part === "." || part === "..")) return false;
  return expectedSuffix ? value.toLowerCase().endsWith(expectedSuffix.toLowerCase()) : true;
}

/**
 * Validate a Cubism .model3.json manifest object before host asset loading (Gate C/D).
 * Checks schema, safe relative paths, and optional parameter group bindings.
 */
export function validateModel3Manifest(
  manifest,
  { parameterDefinitions, requirePhysics = true } = {},
) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["model3 manifest must be an object"];
  }
  if (!Number.isInteger(manifest.Version) || manifest.Version < 3) {
    errors.push("model3 Version must be an integer >= 3");
  }

  const knownIds = Array.isArray(parameterDefinitions)
    ? new Set(parameterDefinitions.map((item) => item?.id).filter((id) => typeof id === "string"))
    : null;

  const refs = manifest.FileReferences;
  if (!refs || typeof refs !== "object" || Array.isArray(refs)) {
    return [...errors, "FileReferences must be an object"];
  }

  if (!isSafeRelativePath(refs.Moc, ".moc3")) {
    errors.push("FileReferences.Moc must be a safe relative .moc3 path");
  }

  if (!Array.isArray(refs.Textures) || refs.Textures.length === 0) {
    errors.push("FileReferences.Textures must be a non-empty array");
  } else {
    for (const [index, tex] of refs.Textures.entries()) {
      if (!isSafeRelativePath(tex, ".png")) {
        errors.push(`FileReferences.Textures[${index}] must be a safe relative .png path`);
      }
    }
  }

  if (refs.Physics === undefined || refs.Physics === null) {
    if (requirePhysics) errors.push("FileReferences.Physics is required");
  } else if (!isSafeRelativePath(refs.Physics, ".physics3.json")) {
    errors.push("FileReferences.Physics must be a safe relative .physics3.json path");
  }

  if (refs.Expressions !== undefined) {
    if (!Array.isArray(refs.Expressions)) {
      errors.push("FileReferences.Expressions must be an array");
    } else {
      const seen = new Set();
      for (const [index, entry] of refs.Expressions.entries()) {
        if (!entry || typeof entry !== "object" || typeof entry.Name !== "string" || !entry.Name.trim()) {
          errors.push(`FileReferences.Expressions[${index}] requires a non-empty Name`);
          continue;
        }
        if (seen.has(entry.Name)) errors.push(`Duplicate expression Name: ${entry.Name}`);
        seen.add(entry.Name);
        if (!isSafeRelativePath(entry.File, ".exp3.json")) {
          errors.push(`Expression ${entry.Name} File must be a safe relative .exp3.json path`);
        }
      }
    }
  }

  if (refs.Motions !== undefined) {
    if (!refs.Motions || typeof refs.Motions !== "object" || Array.isArray(refs.Motions)) {
      errors.push("FileReferences.Motions must be an object");
    } else {
      for (const [groupName, items] of Object.entries(refs.Motions)) {
        if (!Array.isArray(items)) {
          errors.push(`FileReferences.Motions.${groupName} must be an array`);
          continue;
        }
        for (const [index, entry] of items.entries()) {
          if (!entry || typeof entry !== "object" || !isSafeRelativePath(entry.File, ".motion3.json")) {
            errors.push(`FileReferences.Motions.${groupName}[${index}] File must be a safe relative .motion3.json path`);
          }
        }
      }
    }
  }

  if (manifest.Groups !== undefined) {
    if (!Array.isArray(manifest.Groups)) {
      errors.push("Groups must be an array");
    } else {
      for (const [index, group] of manifest.Groups.entries()) {
        if (
          !group ||
          typeof group !== "object" ||
          !["Parameter", "PartOpacity"].includes(group.Target) ||
          typeof group.Name !== "string" ||
          !group.Name.trim() ||
          !Array.isArray(group.Ids)
        ) {
          errors.push(`Groups[${index}] must define valid Target, Name, and Ids array`);
          continue;
        }
        if (group.Target === "Parameter" && knownIds) {
          for (const id of group.Ids) {
            if (!knownIds.has(id)) {
              errors.push(`Groups[${group.Name}] references unknown parameter ID: ${String(id)}`);
            }
          }
        }
      }
    }
  }

  return errors;
}
