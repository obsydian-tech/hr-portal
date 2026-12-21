# NH-375 AC-A15: a stand-in for botocore.exceptions (only what scripts/ci/cleanup-dev-e2e.py imports).
class ClientError(Exception):
    def __init__(self, error_response, operation_name="call"):
        super().__init__(error_response.get("Error", {}).get("Message", "error"))
        self.response = error_response
        self.operation_name = operation_name
