-- Posts can sit in a topic of a group with topics turned on.
ALTER TABLE "telegram_messages" ADD COLUMN "thread_id" INTEGER;
