// NH-375: the one place peopleUpload, peopleUploadSave and the finish step call DynamoDB for single items, so
// each role line has one call site (the permission check lists a line once per call site; a declaration may not list a line twice).
import { DynamoDBClient, GetItemCommand, TransactWriteItemsCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';

const ddb = new DynamoDBClient({});

/** One consistent read of an item of the people table, by key (AttributeValue form). */
export const get = (Key) => ddb.send(new GetItemCommand({ TableName: process.env.CORE_PEOPLE_TABLE, Key, ConsistentRead: true }));
/** One transaction of the people table's items. */
export const transact = (TransactItems) => ddb.send(new TransactWriteItemsCommand({ TransactItems }));
/** One UpdateItem of the people table (input as the SDK takes it). */
export const update = (input) => ddb.send(new UpdateItemCommand(input));
