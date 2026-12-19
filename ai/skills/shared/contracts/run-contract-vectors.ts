import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

export const runContractVectors = (mode: "decoder" | "mapper", subject: (input: Json) => Json, document: Json): void => {
  const record = (value: Json | undefined): value is { readonly [key: string]: Json } =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  const array = (value: Json | undefined): value is readonly Json[] => Array.isArray(value);
  const sameDescriptor = (actual: object, expected: object, key: string, compare: boolean): boolean => {
    if (!compare) {
      return true;
    }

    const observed = Object.getOwnPropertyDescriptor(actual, key);
    const original = Object.getOwnPropertyDescriptor(expected, key);
    return observed !== undefined && original !== undefined && observed.enumerable === original.enumerable &&
      observed.configurable === original.configurable &&
      observed.writable === original.writable && observed.get === original.get && observed.set === original.set;
  };
  const hasExactKeys = (actual: Json | undefined, expected: Json | undefined, compareDescriptors = false): boolean => {
    if (array(expected)) {
      return array(actual) && Reflect.ownKeys(actual).length === expected.length + 1 &&
        (!compareDescriptors || Object.isExtensible(actual) === Object.isExtensible(expected)) &&
        sameDescriptor(actual, expected, "length", compareDescriptors) &&
        expected.every((value, index) => sameDescriptor(actual, expected, String(index), compareDescriptors) &&
          hasExactKeys(actual[index], value, compareDescriptors));
    }

    if (record(expected)) {
      const keys = Object.keys(expected);
      return record(actual) && Reflect.ownKeys(actual).length === keys.length &&
        (!compareDescriptors || Object.isExtensible(actual) === Object.isExtensible(expected)) &&
        keys.every((key) => Object.hasOwn(actual, key) && sameDescriptor(actual, expected, key, compareDescriptors) &&
          hasExactKeys(actual[key], expected[key], compareDescriptors));
    }

    return true;
  };
  const fieldList = (value: Json | undefined): value is readonly string[] =>
    Array.isArray(value) && value.every((item: Json) => typeof item === "string" && item.trim().length > 0);
  assert.equal(typeof subject, "function", "The named application export must be callable.");
  assert.ok(record(document) && document["schemaVersion"] === 1 &&
    Object.keys(document).length === (mode === "decoder" ? 2 : 3), "Pass a version 1 contract with the required fields.");
  const cases = document["cases"];
  const omittedFields = document["omittedFields"];
  if (mode === "mapper") {
    assert.ok(fieldList(omittedFields) && new Set(omittedFields).size === omittedFields.length,
      "A mapper contract specifies omittedFields as an array of distinct names.");
  }

  const names = mode === "decoder"
    ? ["valid", "malformed", "invalidShape", "boundary"]
    : ["exact", "omitPrivate", "optional"];
  assert.ok(record(cases) && Object.keys(cases).length === names.length,
    `The ${mode} contract must contain exactly these cases: ${names.join(", ")}.`);

  for (const name of names) {
    assert.ok(Object.hasOwn(cases, name), `Missing contract case: ${name}.`);
    const vector: Json | undefined = cases[name];
    assert.ok(record(vector) && Object.keys(vector).length === 2 && Object.hasOwn(vector, "input") &&
      Object.hasOwn(vector, "expected"), `Case ${name} must contain input and expected.`);
    const input: Json | undefined = vector["input"];
    const expected: Json | undefined = vector["expected"];
    assert.ok(input !== undefined && expected !== undefined, `Invalid JSON values for ${name}.`);

    if (mode === "decoder") {
      assert.ok(record(expected) && Object.keys(expected).length === 2 && typeof expected["ok"] === "boolean",
        `Expected a structured decoder result for ${name}.`);
      const error: Json | undefined = expected["error"];
      const validResult: boolean = expected["ok"] ? Object.hasOwn(expected, "value") :
        record(error) && typeof error["code"] === "string" && error["code"].trim().length > 0;
      assert.ok(validResult, `Expected a value or a named error code for ${name}.`);
      if (name !== "boundary") {
        assert.equal(expected["ok"], name === "valid", `Unexpected acceptance status specified for ${name}.`);
      }
    }

    if (name === "omitPrivate") {
      assert.ok(fieldList(omittedFields) && (omittedFields.length === 0 || (record(input) && record(expected) &&
        omittedFields.every((field) => Object.hasOwn(input, field) && !Object.hasOwn(expected, field)))),
      "The omitPrivate case must supply each omitted field in the source and exclude it from the expected DTO.");
    }

    const supplied: Json = structuredClone(input);
    const actual: Json = subject(supplied);
    if (mode === "mapper" && fieldList(omittedFields)) {
      assert.ok(omittedFields.every((field) => (!record(expected) || !Object.hasOwn(expected, field)) &&
        (!record(actual) || !Object.hasOwn(actual, field))), `Private output field in the ${name} case.`);
    }

    assert.ok(isDeepStrictEqual(actual, expected) && hasExactKeys(actual, expected),
      `Output differs from the approved ${name} case.`);
    assert.ok(hasExactKeys(supplied, input, true) && isDeepStrictEqual(supplied, input), `The ${name} case changed its input.`);
  }
};
