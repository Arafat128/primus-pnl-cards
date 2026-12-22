// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPrimusZKTLS, Attestation, AttNetworkResponseResolve} from "./interfaces/IPrimusZKTLS.sol";

/// @title PnLReceiptRegistry
/// @notice On-chain registry of Primus zkTLS-verified trader account & PnL receipt cards.
///         Verifies Primus cryptographic attestations for Hyperliquid (live backend zkTLS)
///         and CEX browser-extension templates (Binance, OKX, Bybit), binds trader identity,
///         enforces timestamp freshness and replay protection, and anchors verifiable receipts.
contract PnLReceiptRegistry {
    struct PnLReceipt {
        uint256 id;
        address trader;
        address recipient;
        string venue;
        string metricSummary;
        string accountValueUsd;
        string pnlUsd;
        uint64 attestedAt;
        uint64 anchoredAt;
        bytes32 proofHash;
        bytes32 dataHash;
    }

    IPrimusZKTLS public immutable primusVerifier;

    uint64 public constant MAX_PROOF_AGE = 1 hours;
    uint64 public constant MAX_FUTURE_SKEW = 5 minutes;
    uint256 public constant MAX_PAGE_LIMIT = 100;
    uint256 public constant MAX_METRIC_LEN = 48;

    PnLReceipt[] private _receipts;
    mapping(bytes32 => bool) public usedProofs;
    mapping(address => uint256[]) private _traderReceipts;

    error ZeroVerifierAddress();
    error ReceiptNotFound(uint256 receiptId);
    error InvalidRecipient();
    error UnauthorizedRecipient(address expected, address actual);
    error UnsupportedVenueUrl();
    error InvalidHttpMethod();
    error InvalidRequestBody();
    error InvalidResponseResolve();
    error InvalidJsonData();
    error InvalidMetricValue();
    error InvalidTimestamp();
    error FutureTimestamp(uint64 attestedAt, uint64 currentTime);
    error ProofExpired(uint64 attestedAt, uint64 currentTime);
    error ProofAlreadyUsed(bytes32 proofHash);

    event ReceiptAnchored(
        uint256 indexed receiptId,
        address indexed trader,
        address indexed recipient,
        string venue,
        string accountValueUsd,
        string pnlUsd,
        uint64 attestedAt,
        bytes32 proofHash
    );

    constructor(address _primusVerifier) {
        if (_primusVerifier == address(0)) revert ZeroVerifierAddress();
        primusVerifier = IPrimusZKTLS(_primusVerifier);
    }

    /// @notice Verifies a Primus zkTLS attestation and anchors a permanent PnL receipt card.
    function anchorReceipt(Attestation calldata att) external returns (uint256 receiptId) {
        if (att.recipient == address(0)) revert InvalidRecipient();

        uint64 attestedAt = _validateTimestamp(att.timestamp);
        (string memory venue, address trader, bool isHyperliquid) = _validateVenueAndTrader(att);

        bytes memory dataBytes = bytes(att.data);
        if (dataBytes.length == 0) revert InvalidJsonData();

        string memory accountValueUsd;
        string memory pnlUsd;
        string memory metricSummary;

        if (isHyperliquid) {
            _validateHyperliquidResolves(att.reponseResolve);
            (accountValueUsd, pnlUsd, metricSummary) = _extractHyperliquidMetrics(dataBytes);
        } else {
            _validateCexResolves(venue, att.reponseResolve);
            (accountValueUsd, pnlUsd, metricSummary) = _extractCexMetrics(dataBytes, venue);
        }

        bytes32 proofHash = computeProofHash(att);
        if (usedProofs[proofHash]) revert ProofAlreadyUsed(proofHash);
        usedProofs[proofHash] = true;

        // Verify Primus cryptographic attestation signature on-chain.
        // Note: Primus populates att.attConditions with REVEAL_STRING entries, so do not require it to be empty.
        primusVerifier.verifyAttestation(att);

        receiptId = _receipts.length;
        uint64 anchoredAt = uint64(block.timestamp);
        bytes32 dataHash = keccak256(dataBytes);

        _receipts.push(
            PnLReceipt({
                id: receiptId,
                trader: trader,
                recipient: att.recipient,
                venue: venue,
                metricSummary: metricSummary,
                accountValueUsd: accountValueUsd,
                pnlUsd: pnlUsd,
                attestedAt: attestedAt,
                anchoredAt: anchoredAt,
                proofHash: proofHash,
                dataHash: dataHash
            })
        );
        _traderReceipts[trader].push(receiptId);

        emit ReceiptAnchored(
            receiptId,
            trader,
            att.recipient,
            venue,
            accountValueUsd,
            pnlUsd,
            attestedAt,
            proofHash
        );
    }

    function computeProofHash(Attestation calldata att) public pure returns (bytes32) {
        return keccak256(
            abi.encode(
                att.recipient,
                att.request.url,
                att.request.header,
                att.request.method,
                att.request.body,
                att.data,
                att.timestamp
            )
        );
    }

    function getReceiptCount() external view returns (uint256) {
        return _receipts.length;
    }

    function getReceipt(uint256 receiptId) external view returns (PnLReceipt memory) {
        if (receiptId >= _receipts.length) revert ReceiptNotFound(receiptId);
        return _receipts[receiptId];
    }

    function getReceipts(uint256 offset, uint256 limit) external view returns (PnLReceipt[] memory page) {
        uint256 total = _receipts.length;
        if (offset >= total || limit == 0) {
            return new PnLReceipt[](0);
        }
        uint256 cappedLimit = limit > MAX_PAGE_LIMIT ? MAX_PAGE_LIMIT : limit;
        uint256 remaining = total - offset;
        uint256 count = remaining < cappedLimit ? remaining : cappedLimit;
        page = new PnLReceipt[](count);
        for (uint256 i = 0; i < count; i++) {
            page[i] = _receipts[offset + i];
        }
    }

    function getTraderReceiptIds(address trader) external view returns (uint256[] memory) {
        return _traderReceipts[trader];
    }

    // -------------------------------------------------------------------------
    // Internal validation
    // -------------------------------------------------------------------------

    function _validateTimestamp(uint64 rawTs) internal view returns (uint64 attestedAt) {
        if (rawTs == 0) revert InvalidTimestamp();
        attestedAt = rawTs >= 1e12 ? rawTs / 1000 : rawTs;
        uint64 nowTs = uint64(block.timestamp);
        if (attestedAt > nowTs + MAX_FUTURE_SKEW) {
            revert FutureTimestamp(attestedAt, nowTs);
        }
        if (nowTs > attestedAt + MAX_PROOF_AGE) {
            revert ProofExpired(attestedAt, nowTs);
        }
    }

    function _validateVenueAndTrader(Attestation calldata att)
        internal
        view
        returns (string memory venue, address trader, bool isHyperliquid)
    {
        bytes memory urlBytes = bytes(att.request.url);
        bytes32 methodHash = keccak256(bytes(att.request.method));

        if (keccak256(urlBytes) == keccak256("https://api.hyperliquid.xyz/info")) {
            if (methodHash != keccak256("POST")) revert InvalidHttpMethod();
            bytes memory bodyBytes = bytes(att.request.body);
            if (bodyBytes.length == 0) revert InvalidRequestBody();

            (bool typeFound, bytes memory reqType, bool typeIsStr) = _extractTopLevelJsonField(bodyBytes, "type");
            if (!typeFound || !typeIsStr || keccak256(reqType) != keccak256("clearinghouseState")) {
                revert InvalidRequestBody();
            }

            (bool userFound, bytes memory userBytes, bool userIsStr) = _extractTopLevelJsonField(bodyBytes, "user");
            if (!userFound || !userIsStr) revert InvalidRequestBody();
            if (_countTopLevelJsonKeys(bodyBytes) != 2) revert InvalidRequestBody();
            trader = _parseHexAddress(userBytes);
            if (trader == address(0)) revert InvalidRequestBody();

            // Strict recipient-to-trader binding prevents anyone from forging a card for another address.
            if (att.recipient != trader) {
                revert UnauthorizedRecipient(trader, att.recipient);
            }
            return ("hyperliquid", trader, true);
        }

        // Private CEX browser-extension templates (Binance, OKX, Bybit): exact authenticated endpoints only.
        if (methodHash != keccak256("GET")) {
            revert InvalidHttpMethod();
        }

        bytes32 urlHash = keccak256(urlBytes);
        if (urlHash == keccak256("https://fapi.binance.com/fapi/v2/account")) {
            venue = "binance";
        } else if (urlHash == keccak256("https://www.okx.com/api/v5/account/balance")) {
            venue = "okx";
        } else if (urlHash == keccak256("https://api.bybit.com/v5/account/wallet-balance?accountType=UNIFIED")) {
            venue = "bybit";
        } else {
            revert UnsupportedVenueUrl();
        }

        // Private CEX attestations must be anchored directly by att.recipient.
        if (msg.sender != att.recipient) {
            revert UnauthorizedRecipient(att.recipient, msg.sender);
        }
        return (venue, att.recipient, false);
    }

    function _validateHyperliquidResolves(AttNetworkResponseResolve[] calldata resolves) internal pure {
        uint256 accountValueCount = 0;
        uint256 ntlCount = 0;
        uint256 wdCount = 0;
        uint256 marginCount = 0;
        bytes32 avKey = keccak256("accountValue");
        bytes32 avPath = keccak256("$.marginSummary.accountValue");
        bytes32 ntlKey = keccak256("totalNtlPos");
        bytes32 ntlPath = keccak256("$.marginSummary.totalNtlPos");
        bytes32 wdKey = keccak256("withdrawable");
        bytes32 wdPath = keccak256("$.withdrawable");
        bytes32 marginKey = keccak256("totalMarginUsed");
        bytes32 marginPath = keccak256("$.marginSummary.totalMarginUsed");

        for (uint256 i = 0; i < resolves.length; i++) {
            bytes32 ptHash = keccak256(bytes(resolves[i].parseType));
            if (ptHash != keccak256("") && ptHash != keccak256("json")) {
                revert InvalidResponseResolve();
            }
            bytes32 kHash = keccak256(bytes(resolves[i].keyName));
            bytes32 pHash = keccak256(bytes(resolves[i].parsePath));
            if (kHash == avKey) {
                if (pHash != avPath) revert InvalidResponseResolve();
                accountValueCount++;
            } else if (kHash == ntlKey) {
                if (pHash != ntlPath) revert InvalidResponseResolve();
                ntlCount++;
            } else if (kHash == wdKey) {
                if (pHash != wdPath) revert InvalidResponseResolve();
                wdCount++;
            } else if (kHash == marginKey) {
                if (pHash != marginPath) revert InvalidResponseResolve();
                marginCount++;
            } else {
                revert InvalidResponseResolve();
            }
        }

        if (accountValueCount != 1 || ntlCount > 1 || wdCount > 1 || marginCount > 1) {
            revert InvalidResponseResolve();
        }
    }

    function _extractHyperliquidMetrics(bytes memory dataBytes)
        internal
        pure
        returns (string memory accountValueUsd, string memory pnlUsd, string memory metricSummary)
    {
        (bool avFound, bytes memory avVal,) = _extractTopLevelJsonField(dataBytes, "accountValue");
        if (!avFound || !_isValidDecimalString(avVal)) revert InvalidMetricValue();
        accountValueUsd = string(avVal);

        (bool pnlFound, bytes memory pnlVal,) = _extractTopLevelJsonField(dataBytes, "pnl");
        if (pnlFound) {
            if (!_isValidDecimalString(pnlVal)) revert InvalidMetricValue();
            pnlUsd = string(pnlVal);
        } else {
            pnlUsd = "0";
        }

        (bool wdFound, bytes memory wdVal,) = _extractTopLevelJsonField(dataBytes, "withdrawable");
        if (wdFound && !_isValidDecimalString(wdVal)) revert InvalidMetricValue();

        (bool ntlFound, bytes memory ntlVal,) = _extractTopLevelJsonField(dataBytes, "totalNtlPos");
        if (ntlFound && !_isValidDecimalString(ntlVal)) revert InvalidMetricValue();

        (bool mFound, bytes memory mVal,) = _extractTopLevelJsonField(dataBytes, "totalMarginUsed");
        if (mFound && !_isValidDecimalString(mVal)) revert InvalidMetricValue();

        metricSummary = string.concat(
            "withdrawable=",
            wdFound ? string(wdVal) : "0",
            ";notional=",
            ntlFound ? string(ntlVal) : "0",
            ";marginUsed=",
            mFound ? string(mVal) : "0"
        );
    }

    function _validateCexResolves(string memory venue, AttNetworkResponseResolve[] calldata resolves) internal pure {
        if (resolves.length == 0) revert InvalidResponseResolve();

        bytes32 venueHash = keccak256(bytes(venue));
        bytes32 expectedAvPath;
        bytes32 expectedPnlPath;
        if (venueHash == keccak256("binance")) {
            expectedAvPath = keccak256("$.totalWalletBalance");
            expectedPnlPath = keccak256("$.totalUnrealizedProfit");
        } else if (venueHash == keccak256("okx")) {
            expectedAvPath = keccak256("$.data[0].totalEq");
            expectedPnlPath = keccak256("$.data[0].upl");
        } else if (venueHash == keccak256("bybit")) {
            expectedAvPath = keccak256("$.result.list[0].totalEquity");
            expectedPnlPath = keccak256("$.result.list[0].totalPerpUPL");
        } else {
            revert UnsupportedVenueUrl();
        }

        bytes32 avKey = keccak256("accountValue");
        bytes32 pnlKey = keccak256("pnl");
        uint256 avCount = 0;
        uint256 pnlCount = 0;

        for (uint256 i = 0; i < resolves.length; i++) {
            bytes32 ptHash = keccak256(bytes(resolves[i].parseType));
            if (ptHash != keccak256("") && ptHash != keccak256("json")) {
                revert InvalidResponseResolve();
            }
            bytes32 kHash = keccak256(bytes(resolves[i].keyName));
            bytes32 pHash = keccak256(bytes(resolves[i].parsePath));
            if (kHash == avKey) {
                if (pHash != expectedAvPath) revert InvalidResponseResolve();
                avCount++;
            } else if (kHash == pnlKey) {
                if (pHash != expectedPnlPath) revert InvalidResponseResolve();
                pnlCount++;
            } else {
                revert InvalidResponseResolve();
            }
        }

        if (avCount > 1 || pnlCount > 1 || (avCount == 0 && pnlCount == 0)) {
            revert InvalidResponseResolve();
        }
    }

    function _extractCexMetrics(bytes memory dataBytes, string memory venue)
        internal
        pure
        returns (string memory accountValueUsd, string memory pnlUsd, string memory metricSummary)
    {
        (bool avFound, bytes memory avVal,) = _extractTopLevelJsonField(dataBytes, "accountValue");
        if (!avFound) {
            (avFound, avVal,) = _extractTopLevelJsonField(dataBytes, "balance");
        }
        if (!avFound) {
            (avFound, avVal,) = _extractTopLevelJsonField(dataBytes, "totalEquity");
        }

        (bool pnlFound, bytes memory pnlVal,) = _extractTopLevelJsonField(dataBytes, "pnl");
        if (!avFound && !pnlFound) revert InvalidMetricValue();

        if (avFound) {
            if (!_isValidDecimalString(avVal)) revert InvalidMetricValue();
            accountValueUsd = string(avVal);
        } else {
            accountValueUsd = "0";
        }

        if (pnlFound) {
            if (!_isValidDecimalString(pnlVal)) revert InvalidMetricValue();
            pnlUsd = string(pnlVal);
        } else {
            pnlUsd = "0";
        }

        metricSummary = string.concat("venue=", venue, ";source=cex-extension");
    }

    // -------------------------------------------------------------------------
    // Parsing & string helpers
    // -------------------------------------------------------------------------

    function _startsWith(bytes memory str, bytes memory prefix) internal pure returns (bool) {
        if (str.length < prefix.length) return false;
        for (uint256 i = 0; i < prefix.length; i++) {
            if (str[i] != prefix[i]) return false;
        }
        return true;
    }

    function _parseHexAddress(bytes memory b) internal pure returns (address) {
        if (b.length != 42) return address(0);
        if (b[0] != "0" || (b[1] != "x" && b[1] != "X")) return address(0);
        uint160 acc = 0;
        for (uint256 i = 2; i < 42; i++) {
            uint8 c = uint8(b[i]);
            uint8 nibble;
            if (c >= 48 && c <= 57) {
                nibble = c - 48;
            } else if (c >= 65 && c <= 70) {
                nibble = c - 55;
            } else if (c >= 97 && c <= 102) {
                nibble = c - 87;
            } else {
                return address(0);
            }
            acc = (acc << 4) | uint160(nibble);
        }
        return address(acc);
    }

    function _isValidDecimalString(bytes memory b) internal pure returns (bool) {
        uint256 len = b.length;
        if (len == 0 || len > MAX_METRIC_LEN) return false;
        uint256 i = 0;
        if (b[0] == 0x2d || b[0] == 0x2b) {
            // leading '-' or '+'
            i = 1;
            if (len == 1) return false;
        }
        bool seenDot = false;
        bool seenDigit = false;
        for (; i < len; i++) {
            bytes1 c = b[i];
            if (c >= 0x30 && c <= 0x39) {
                seenDigit = true;
            } else if (c == 0x2e && !seenDot) {
                seenDot = true;
            } else {
                return false;
            }
        }
        return seenDigit;
    }

    function _skipWs(bytes memory b, uint256 i) internal pure returns (uint256) {
        while (i < b.length) {
            bytes1 c = b[i];
            if (c == 0x20 || c == 0x09 || c == 0x0a || c == 0x0d) {
                i++;
            } else {
                break;
            }
        }
        return i;
    }

    function _readJsonString(bytes memory b, uint256 i) internal pure returns (bytes memory str, uint256 nextIdx) {
        if (i >= b.length || b[i] != 0x22) revert InvalidJsonData();
        i++;
        uint256 start = i;
        while (i < b.length) {
            bytes1 c = b[i];
            if (c == 0x5c) {
                i += 2;
                if (i > b.length) revert InvalidJsonData();
                continue;
            }
            if (c == 0x22) {
                uint256 len = i - start;
                str = new bytes(len);
                for (uint256 k = 0; k < len; k++) {
                    str[k] = b[start + k];
                }
                return (str, i + 1);
            }
            if (uint8(c) < 0x20) revert InvalidJsonData();
            i++;
        }
        revert InvalidJsonData();
    }

    function _skipNestedJson(bytes memory b, uint256 i) internal pure returns (uint256) {
        bytes1 openChar = b[i];
        bytes1 closeChar = openChar == 0x7b ? bytes1(0x7d) : bytes1(0x5d);
        uint256 depth = 1;
        i++;
        while (i < b.length && depth > 0) {
            bytes1 c = b[i];
            if (c == 0x22) {
                (, i) = _readJsonString(b, i);
                continue;
            }
            if (c == openChar) {
                depth++;
            } else if (c == closeChar) {
                depth--;
            }
            i++;
        }
        if (depth != 0) revert InvalidJsonData();
        return i;
    }

    /// @dev Counts top-level keys in a validated JSON object (rejects escaped keys).
    function _countTopLevelJsonKeys(bytes memory json) internal pure returns (uint256 count) {
        uint256 i = _skipWs(json, 0);
        if (i >= json.length || json[i] != 0x7b) revert InvalidJsonData();
        i = _skipWs(json, i + 1);
        if (i < json.length && json[i] == 0x7d) return 0;

        while (true) {
            bytes memory key;
            (key, i) = _readJsonString(json, i);
            for (uint256 k = 0; k < key.length; k++) {
                if (key[k] == 0x5c) revert InvalidJsonData();
            }
            count++;
            i = _skipWs(json, i);
            if (i >= json.length || json[i] != 0x3a) revert InvalidJsonData();
            i = _skipWs(json, i + 1);
            if (i >= json.length) revert InvalidJsonData();

            bytes1 c = json[i];
            if (c == 0x22) {
                (, i) = _readJsonString(json, i);
            } else if (c == 0x7b || c == 0x5b) {
                i = _skipNestedJson(json, i);
            } else {
                uint256 start = i;
                while (i < json.length) {
                    bytes1 vc = json[i];
                    if (vc == 0x2c || vc == 0x7d || vc == 0x20 || vc == 0x09 || vc == 0x0a || vc == 0x0d) {
                        break;
                    }
                    i++;
                }
                if (i == start) revert InvalidJsonData();
            }

            i = _skipWs(json, i);
            if (i >= json.length) revert InvalidJsonData();
            if (json[i] == 0x2c) {
                i = _skipWs(json, i + 1);
                continue;
            }
            if (json[i] == 0x7d) {
                i = _skipWs(json, i + 1);
                if (i != json.length) revert InvalidJsonData();
                return count;
            }
            revert InvalidJsonData();
        }
    }

    /// @dev Strictly parses a top-level JSON object and extracts the value for targetKey.
    ///      Reverts on malformed JSON, trailing characters, or duplicate occurrences of targetKey.
    function _extractTopLevelJsonField(bytes memory json, bytes memory targetKey)
        internal
        pure
        returns (bool found, bytes memory value, bool isString)
    {
        uint256 i = _skipWs(json, 0);
        if (i >= json.length || json[i] != 0x7b) revert InvalidJsonData();
        i = _skipWs(json, i + 1);

        if (i < json.length && json[i] == 0x7d) {
            i = _skipWs(json, i + 1);
            if (i != json.length) revert InvalidJsonData();
            return (false, "", false);
        }

        bytes32 targetHash = keccak256(targetKey);

        while (true) {
            bytes memory key;
            (key, i) = _readJsonString(json, i);
            for (uint256 k = 0; k < key.length; k++) {
                if (key[k] == 0x5c) revert InvalidJsonData(); // reject escaped keys (e.g. \u0075ser)
            }
            i = _skipWs(json, i);
            if (i >= json.length || json[i] != 0x3a) revert InvalidJsonData();
            i = _skipWs(json, i + 1);
            if (i >= json.length) revert InvalidJsonData();

            bytes memory val;
            bool valIsString = false;
            bytes1 c = json[i];
            if (c == 0x22) {
                (val, i) = _readJsonString(json, i);
                valIsString = true;
            } else if (c == 0x7b || c == 0x5b) {
                i = _skipNestedJson(json, i);
            } else {
                uint256 start = i;
                while (i < json.length) {
                    bytes1 vc = json[i];
                    if (vc == 0x2c || vc == 0x7d || vc == 0x20 || vc == 0x09 || vc == 0x0a || vc == 0x0d) {
                        break;
                    }
                    i++;
                }
                if (i == start) revert InvalidJsonData();
                uint256 len = i - start;
                val = new bytes(len);
                for (uint256 k = 0; k < len; k++) {
                    val[k] = json[start + k];
                }
            }

            if (keccak256(key) == targetHash) {
                if (found) revert InvalidJsonData(); // reject duplicate keys
                found = true;
                value = val;
                isString = valIsString;
            }

            i = _skipWs(json, i);
            if (i >= json.length) revert InvalidJsonData();
            if (json[i] == 0x2c) {
                i = _skipWs(json, i + 1);
                continue;
            }
            if (json[i] == 0x7d) {
                i = _skipWs(json, i + 1);
                if (i != json.length) revert InvalidJsonData();
                return (found, value, isString);
            }
            revert InvalidJsonData();
        }
    }
}
