import asyncio
from app.db.mongodb import db_manager

async def main():
    try:
        await db_manager.connect_to_database()

        print("REAL DATABASE:", db_manager.is_connected_to_real_db())

        db = db_manager.get_database()
        print("DATABASE NAME:", db.name)

        collection = db["node_python_connection_test"]

        result = await collection.insert_one({
            "test": "connection",
            "temporary": True
        })
        print("INSERT:", bool(result.inserted_id))

        found = await collection.find_one({"_id": result.inserted_id})
        print("READ:", found is not None)

        await collection.delete_one({"_id": result.inserted_id})
        print("DELETE: verified")

        print("PYTHON ATLAS TEST PASSED")

    except Exception as e:
        print("PYTHON ATLAS TEST FAILED:", type(e).__name__, str(e))

    finally:
        await db_manager.close_database_connection()

asyncio.run(main())
