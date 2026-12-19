import english from "@/features/reading-preferences/i18n/en.json" with { type: "json" };
import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareSizePreview } from "@/features/reading-preferences/model/size-preview/size-preview.view-model";

void test("accepts: normal case", () => {
  const preview = prepareSizePreview({ defaultId: "M", options: [
    { id: "XS", sentences: 3 }, { id: "S", sentences: 6 }, { id: "M", sentences: 9 },
    { id: "L", sentences: 12 }, { id: "XL", sentences: 15 },
  ] }, Object.values(english.sentences));
  assert.deepEqual(preview, {
    options: [
      { id: "XS", text: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes." },
      { id: "S", text: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances." },
      { id: "M", text: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances. Trees line the paths leading to the bridge. Cyclists will also be able to use the bridge. The city says the opening will take place at ten o'clock." },
      { id: "L", text: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances. Trees line the paths leading to the bridge. Cyclists will also be able to use the bridge. The city says the opening will take place at ten o'clock. A guided walk will accompany the opening. Participants will learn the history of both riverbanks. The walk will be free." },
      { id: "XL", text: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances. Trees line the paths leading to the bridge. Cyclists will also be able to use the bridge. The city says the opening will take place at ten o'clock. A guided walk will accompany the opening. Participants will learn the history of both riverbanks. The walk will be free. Construction took two years. The city funded the project from its budget. After opening, the area around the bridge will be accessible around the clock." },
    ],
    initial: { id: "M", text: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances. Trees line the paths leading to the bridge. Cyclists will also be able to use the bridge. The city says the opening will take place at ten o'clock." },
  });
});

void test("handles: boundary case", () => {
  assert.deepEqual(prepareSizePreview({ defaultId: "XS", options: [{ id: "XL", sentences: 15 }, { id: "XS", sentences: 3 }] }, Object.values(english.sentences)), {
    options: [
      { id: "XL", text: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances. Trees line the paths leading to the bridge. Cyclists will also be able to use the bridge. The city says the opening will take place at ten o'clock. A guided walk will accompany the opening. Participants will learn the history of both riverbanks. The walk will be free. Construction took two years. The city funded the project from its budget. After opening, the area around the bridge will be accessible around the clock." },
      { id: "XS", text: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes." },
    ],
    initial: { id: "XS", text: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes." },
  });
});

void test("rejects: invalid case", () => {
  assert.equal(prepareSizePreview({ defaultId: "M", options: [{ id: "S", sentences: 6 }] }, Object.values(english.sentences)), null);
});

void test("rejects duplicate ids", () => {
  assert.equal(prepareSizePreview({ defaultId: "S", options: [{ id: "S", sentences: 6 }, { id: "S", sentences: 9 }] }, Object.values(english.sentences)), null);
});

void test("rejects empty options", () => {
  assert.equal(prepareSizePreview({ defaultId: "M", options: [] }, Object.values(english.sentences)), null);
});
