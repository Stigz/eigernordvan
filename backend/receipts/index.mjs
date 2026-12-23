import { DynamoDBClient, GetItemCommand } from "@aws-sdk/client-dynamodb";
import { S3Client, GetObjectCommand, PutObjectCommand, paginateListObjectsV2 } from "@aws-sdk/client-s3";
import { receiptHandler } from "./service.mjs";

const db = new DynamoDBClient({});
const files = new S3Client({});
const Bucket = process.env.RECEIPT_BUCKET;
const Prefix = "receipts/";

const store = {
  async isExpense(id) {
    const { Item } = await db.send(new GetItemCommand({
      TableName: process.env.COST_TABLE_NAME,
      Key: { id: { S: "cost-entry#" + id } },
      ConsistentRead: true,
    }));
    return Item && JSON.parse(Item.payload.S).type === "expense";
  },
  async list() {
    const ids = [];
    for await (const page of paginateListObjectsV2({ client: files }, { Bucket, Prefix })) {
      for (const object of page.Contents || []) ids.push(object.Key.slice(Prefix.length));
    }
    return ids;
  },
  async get(id) {
    const { Body } = await files.send(new GetObjectCommand({ Bucket, Key: Prefix + id }));
    return Buffer.from(await Body.transformToByteArray());
  },
  async put(id, Body, ContentType) {
    await files.send(new PutObjectCommand({
      Bucket, Key: Prefix + id, Body, ContentType, IfNoneMatch: "*", ServerSideEncryption: "AES256",
    }));
  },
};

export const handler = receiptHandler({ store, secret: process.env.RECEIPT_SIGNING_KEY });
