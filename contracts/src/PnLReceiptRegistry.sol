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
    uint256 public constant MAX_HL_POSITIONS = 512;
    uint256 internal constant PNL_SCALE = 1e12;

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
        uint256 positionsCount = 0;
        bytes32 avKey = keccak256("accountValue");
        bytes32 avPath = keccak256("$.marginSummary.accountValue");
        bytes32 ntlKey = keccak256("totalNtlPos");
        bytes32 ntlPath = keccak256("$.marginSummary.totalNtlPos");
        bytes32 wdKey = keccak256("withdrawable");
        bytes32 wdPath = keccak256("$.withdrawable");
        bytes32 marginKey = keccak256("totalMarginUsed");
        bytes32 marginPath = keccak256("$.marginSummary.totalMarginUsed");
        // Hyperliquid has no top-level `pnl`. Unrealized PnL lives on each open
        // position, so the attested payload must include the full positions array.
        bytes32 positionsKey = keccak256("assetPositions");
        bytes32 positionsPath = keccak256("$.assetPositions");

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
            } else if (kHash == positionsKey) {
                if (pHash != positionsPath) revert InvalidResponseResolve();
                positionsCount++;
            } else {
                revert InvalidResponseResolve();
            }
        }

        if (
            accountValueCount != 1 || positionsCount != 1 || ntlCount > 1 || wdCount > 1
                || marginCount > 1
        ) {
            revert InvalidResponseResolve();
        }
    }

    function _extractHyperliquidMetrics(bytes memory dataBytes)
        internal
        pure
        returns (string memory accountValueUsd, string memory pnlUsd, string memory metricSummary)
    {
        uint256 i = _skipWs(dataBytes, 0);
        if (i >= dataBytes.length || dataBytes[i] != 0x7b) revert InvalidJsonData();
        i = _skipWs(dataBytes, i + 1);
        if (i < dataBytes.length && dataBytes[i] == 0x7d) {
            i = _skipWs(dataBytes, i + 1);
            if (i != dataBytes.length) revert InvalidJsonData();
            revert InvalidMetricValue();
        }

        bool avFound;
        bytes memory avVal;
        bool wdFound;
        bytes memory wdVal;
        bool ntlFound;
        bytes memory ntlVal;
        bool mFound;
        bytes memory mVal;
        bool posFound;
        bytes memory posRaw;
        bool posIsString;

        while (true) {
            bytes memory key;
            (key, i) = _readJsonString(dataBytes, i);
            for (uint256 k = 0; k < key.length; k++) {
                if (key[k] == 0x5c) revert InvalidJsonData();
            }
            i = _skipWs(dataBytes, i);
            if (i >= dataBytes.length || dataBytes[i] != 0x3a) revert InvalidJsonData();
            i = _skipWs(dataBytes, i + 1);
            if (i >= dataBytes.length) revert InvalidJsonData();

            bytes32 kh = keccak256(key);
            bool isAv = kh == keccak256("accountValue");
            bool isWd = kh == keccak256("withdrawable");
            bool isNtl = kh == keccak256("totalNtlPos");
            bool isM = kh == keccak256("totalMarginUsed");
            bool isPos = kh == keccak256("assetPositions");
            bool wanted = isAv || isWd || isNtl || isM || isPos;

            bytes memory val;
            bool valIsString = false;
            bytes1 c = dataBytes[i];
            if (c == 0x22) {
                if (wanted) {
                    (val, i) = _readJsonString(dataBytes, i);
                    valIsString = true;
                } else {
                    i = _skipJsonString(dataBytes, i);
                }
            } else if (c == 0x7b || c == 0x5b) {
                uint256 start = i;
                i = _skipNestedJson(dataBytes, i);
                if (isPos) {
                    val = _slice(dataBytes, start, i);
                }
            } else {
                uint256 start = i;
                while (i < dataBytes.length) {
                    bytes1 vc = dataBytes[i];
                    if (vc == 0x2c || vc == 0x7d || vc == 0x20 || vc == 0x09 || vc == 0x0a || vc == 0x0d) {
                        break;
                    }
                    i++;
                }
                if (i == start) revert InvalidJsonData();
                if (wanted) {
                    val = _slice(dataBytes, start, i);
                }
            }

            if (isAv) {
                if (avFound) revert InvalidJsonData();
                avFound = true;
                avVal = val;
            } else if (isWd) {
                if (wdFound) revert InvalidJsonData();
                wdFound = true;
                wdVal = val;
            } else if (isNtl) {
                if (ntlFound) revert InvalidJsonData();
                ntlFound = true;
                ntlVal = val;
            } else if (isM) {
                if (mFound) revert InvalidJsonData();
                mFound = true;
                mVal = val;
            } else if (isPos) {
                if (posFound) revert InvalidJsonData();
                posFound = true;
                posRaw = val;
                posIsString = valIsString;
            }

            i = _skipWs(dataBytes, i);
            if (i >= dataBytes.length) revert InvalidJsonData();
            if (dataBytes[i] == 0x2c) {
                i = _skipWs(dataBytes, i + 1);
                continue;
            }
            if (dataBytes[i] == 0x7d) {
                i = _skipWs(dataBytes, i + 1);
                if (i != dataBytes.length) revert InvalidJsonData();
                break;
            }
            revert InvalidJsonData();
        }

        if (!avFound || !_isValidDecimalString(avVal)) revert InvalidMetricValue();
        if (!posFound) revert InvalidMetricValue();
        if (wdFound && !_isValidDecimalString(wdVal)) revert InvalidMetricValue();
        if (ntlFound && !_isValidDecimalString(ntlVal)) revert InvalidMetricValue();
        if (mFound && !_isValidDecimalString(mVal)) revert InvalidMetricValue();

        accountValueUsd = string(avVal);
        // Ignore any unbound top-level `pnl` key. Real Hyperliquid PnL is the sum of
        // attested `assetPositions[*].position.unrealizedPnl` values.
        pnlUsd = _sumHyperliquidUnrealizedPnlRaw(posRaw, posIsString);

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

    /// @dev Sums unrealizedPnl across the attested Hyperliquid assetPositions array in place (no per-entry copies).
    function _sumHyperliquidUnrealizedPnlRaw(bytes memory raw, bool isString) internal pure returns (string memory) {
        bytes memory positionsJson = raw;
        if (isString) {
            positionsJson = _unescapeJsonString(raw);
        }
        uint256 len = positionsJson.length;
        uint256 i = _skipWs(positionsJson, 0);
        if (i >= len || positionsJson[i] != 0x5b) revert InvalidJsonData();

        int256 total = 0;
        uint256 count = 0;
        i = _skipWs(positionsJson, i + 1);
        if (i < len && positionsJson[i] == 0x5d) {
            i = _skipWs(positionsJson, i + 1);
            if (i != len) revert InvalidJsonData();
            return "0";
        }

        while (true) {
            if (count >= MAX_HL_POSITIONS) revert InvalidMetricValue();
            i = _skipWs(positionsJson, i);
            if (i >= len || positionsJson[i] != 0x7b) revert InvalidJsonData();
            int256 entryPnl;
            (entryPnl, i) = _parsePositionEntryInPlace(positionsJson, i);
            total += entryPnl;
            unchecked {
                ++count;
            }

            i = _skipWs(positionsJson, i);
            if (i >= len) revert InvalidJsonData();
            if (positionsJson[i] == 0x2c) {
                unchecked {
                    ++i;
                }
                continue;
            }
            if (positionsJson[i] == 0x5d) {
                i = _skipWs(positionsJson, i + 1);
                if (i != len) revert InvalidJsonData();
                return _formatSignedDecimal(total);
            }
            revert InvalidJsonData();
        }
        revert InvalidJsonData();
    }

    function _readUnescapedKeyBounds(bytes memory b, uint256 i)
        internal
        pure
        returns (uint256 start, uint256 end, uint256 nextIdx)
    {
        uint256 len = b.length;
        if (i >= len || b[i] != 0x22) revert InvalidJsonData();
        unchecked {
            ++i;
        }
        start = i;
        while (i < len) {
            bytes1 c = b[i];
            if (c == 0x5c) revert InvalidJsonData();
            if (c == 0x22) {
                return (start, i, i + 1);
            }
            if (uint8(c) < 0x20) revert InvalidJsonData();
            unchecked {
                ++i;
            }
        }
        revert InvalidJsonData();
    }

    function _sliceEquals(bytes memory b, uint256 start, uint256 end, bytes memory target)
        internal
        pure
        returns (bool)
    {
        if (end - start != target.length) return false;
        uint256 tlen = target.length;
        for (uint256 k = 0; k < tlen;) {
            if (b[start + k] != target[k]) return false;
            unchecked {
                ++k;
            }
        }
        return true;
    }

    function _parsePositionEntryInPlace(bytes memory b, uint256 i)
        internal
        pure
        returns (int256 pnl, uint256 nextIdx)
    {
        uint256 len = b.length;
        if (i >= len || b[i] != 0x7b) revert InvalidJsonData();
        i = _skipWs(b, i + 1);
        if (i < len && b[i] == 0x7d) revert InvalidMetricValue();

        bool posFound = false;
        while (true) {
            uint256 kStart;
            uint256 kEnd;
            (kStart, kEnd, i) = _readUnescapedKeyBounds(b, i);
            i = _skipWs(b, i);
            if (i >= len || b[i] != 0x3a) revert InvalidJsonData();
            i = _skipWs(b, i + 1);
            if (i >= len) revert InvalidJsonData();

            bool isPos = _sliceEquals(b, kStart, kEnd, "position");
            bytes1 c = b[i];
            if (isPos) {
                if (posFound) revert InvalidJsonData();
                if (c != 0x7b) revert InvalidMetricValue();
                posFound = true;
                (pnl, i) = _parsePositionObjectInPlace(b, i);
            } else if (c == 0x22) {
                i = _skipJsonString(b, i);
            } else if (c == 0x7b || c == 0x5b) {
                i = _skipNestedJson(b, i);
            } else {
                uint256 start = i;
                while (i < len) {
                    bytes1 vc = b[i];
                    if (vc == 0x2c || vc == 0x7d || vc == 0x20 || vc == 0x09 || vc == 0x0a || vc == 0x0d) {
                        break;
                    }
                    unchecked {
                        ++i;
                    }
                }
                if (i == start) revert InvalidJsonData();
            }

            i = _skipWs(b, i);
            if (i >= len) revert InvalidJsonData();
            if (b[i] == 0x2c) {
                i = _skipWs(b, i + 1);
                continue;
            }
            if (b[i] == 0x7d) {
                if (!posFound) revert InvalidMetricValue();
                return (pnl, i + 1);
            }
            revert InvalidJsonData();
        }
    }

    function _parsePositionObjectInPlace(bytes memory b, uint256 i)
        internal
        pure
        returns (int256 pnl, uint256 nextIdx)
    {
        uint256 len = b.length;
        if (i >= len || b[i] != 0x7b) revert InvalidJsonData();
        i = _skipWs(b, i + 1);
        if (i < len && b[i] == 0x7d) revert InvalidMetricValue();

        bool pnlFound = false;
        while (true) {
            uint256 kStart;
            uint256 kEnd;
            (kStart, kEnd, i) = _readUnescapedKeyBounds(b, i);
            i = _skipWs(b, i);
            if (i >= len || b[i] != 0x3a) revert InvalidJsonData();
            i = _skipWs(b, i + 1);
            if (i >= len) revert InvalidJsonData();

            bool isPnl = _sliceEquals(b, kStart, kEnd, "unrealizedPnl");
            bytes1 c = b[i];
            if (isPnl) {
                if (pnlFound) revert InvalidJsonData();
                bytes memory pnlRaw;
                if (c == 0x22) {
                    (pnlRaw, i) = _readJsonString(b, i);
                } else if (c == 0x7b || c == 0x5b) {
                    revert InvalidMetricValue();
                } else {
                    uint256 start = i;
                    while (i < len) {
                        bytes1 vc = b[i];
                        if (vc == 0x2c || vc == 0x7d || vc == 0x20 || vc == 0x09 || vc == 0x0a || vc == 0x0d) {
                            break;
                        }
                        unchecked {
                            ++i;
                        }
                    }
                    if (i == start) revert InvalidJsonData();
                    pnlRaw = _slice(b, start, i);
                }
                if (!_isValidDecimalString(pnlRaw)) revert InvalidMetricValue();
                pnl = _parseSignedDecimal(pnlRaw);
                pnlFound = true;
            } else if (c == 0x22) {
                i = _skipJsonString(b, i);
            } else if (c == 0x7b || c == 0x5b) {
                i = _skipNestedJson(b, i);
            } else {
                uint256 start = i;
                while (i < len) {
                    bytes1 vc = b[i];
                    if (vc == 0x2c || vc == 0x7d || vc == 0x20 || vc == 0x09 || vc == 0x0a || vc == 0x0d) {
                        break;
                    }
                    unchecked {
                        ++i;
                    }
                }
                if (i == start) revert InvalidJsonData();
            }

            i = _skipWs(b, i);
            if (i >= len) revert InvalidJsonData();
            if (b[i] == 0x2c) {
                i = _skipWs(b, i + 1);
                continue;
            }
            if (b[i] == 0x7d) {
                if (!pnlFound) revert InvalidMetricValue();
                return (pnl, i + 1);
            }
            revert InvalidJsonData();
        }
    }

    function _parseSignedDecimal(bytes memory b) internal pure returns (int256) {
        uint256 len = b.length;
        uint256 i = 0;
        int256 sign = 1;
        if (b[0] == 0x2d) {
            sign = -1;
            i = 1;
        } else if (b[0] == 0x2b) {
            i = 1;
        }

        uint256 intPart = 0;
        bool seenDot = false;
        uint256 fracDigits = 0;
        uint256 fracPart = 0;
        for (; i < len; i++) {
            bytes1 c = b[i];
            if (c == 0x2e) {
                seenDot = true;
                continue;
            }
            uint256 digit = uint256(uint8(c) - 48);
            if (!seenDot) {
                intPart = intPart * 10 + digit;
            } else {
                if (fracDigits >= 12) revert InvalidMetricValue();
                fracPart = fracPart * 10 + digit;
                fracDigits++;
            }
        }
        while (fracDigits < 12) {
            fracPart *= 10;
            fracDigits++;
        }
        uint256 scaled = intPart * PNL_SCALE + fracPart;
        int256 signedScaled = int256(scaled);
        return sign < 0 ? -signedScaled : signedScaled;
    }

    function _formatSignedDecimal(int256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        bool negative = value < 0;
        uint256 absVal = uint256(negative ? -value : value);
        uint256 intPart = absVal / PNL_SCALE;
        uint256 fracPart = absVal % PNL_SCALE;

        string memory intStr = _uintToString(intPart);
        if (fracPart == 0) {
            return negative ? string.concat("-", intStr) : intStr;
        }

        bytes memory fracBuf = new bytes(12);
        for (uint256 i = 0; i < 12; i++) {
            fracBuf[11 - i] = bytes1(uint8(48 + (fracPart % 10)));
            fracPart /= 10;
        }
        uint256 fracLen = 12;
        while (fracLen > 0 && fracBuf[fracLen - 1] == 0x30) {
            fracLen--;
        }
        bytes memory fracTrimmed = new bytes(fracLen);
        for (uint256 j = 0; j < fracLen; j++) {
            fracTrimmed[j] = fracBuf[j];
        }
        return negative
            ? string.concat("-", intStr, ".", string(fracTrimmed))
            : string.concat(intStr, ".", string(fracTrimmed));
    }

    function _uintToString(uint256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        uint256 temp = value;
        uint256 digits;
        while (temp != 0) {
            digits++;
            temp /= 10;
        }
        bytes memory buf = new bytes(digits);
        while (value != 0) {
            digits--;
            buf[digits] = bytes1(uint8(48 + (value % 10)));
            value /= 10;
        }
        return string(buf);
    }

    function _slice(bytes memory b, uint256 start, uint256 end) internal pure returns (bytes memory out) {
        if (end < start || end > b.length) revert InvalidJsonData();
        uint256 len = end - start;
        out = new bytes(len);
        for (uint256 i = 0; i < len; i++) {
            out[i] = b[start + i];
        }
    }

    function _unescapeJsonString(bytes memory s) internal pure returns (bytes memory out) {
        bytes memory buf = new bytes(s.length);
        uint256 n = 0;
        for (uint256 i = 0; i < s.length; i++) {
            if (s[i] == 0x5c) {
                i++;
                if (i >= s.length) revert InvalidJsonData();
                bytes1 c = s[i];
                if (c == 0x22 || c == 0x5c || c == 0x2f) {
                    buf[n++] = c;
                } else if (c == 0x6e) {
                    buf[n++] = 0x0a;
                } else if (c == 0x74) {
                    buf[n++] = 0x09;
                } else if (c == 0x72) {
                    buf[n++] = 0x0d;
                } else {
                    revert InvalidJsonData();
                }
            } else {
                buf[n++] = s[i];
            }
        }
        out = new bytes(n);
        for (uint256 j = 0; j < n; j++) {
            out[j] = buf[j];
        }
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
        uint256 len = b.length;
        while (i < len) {
            bytes1 c = b[i];
            if (c == 0x20 || c == 0x09 || c == 0x0a || c == 0x0d) {
                unchecked {
                    ++i;
                }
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

    function _skipJsonString(bytes memory b, uint256 i) internal pure returns (uint256) {
        uint256 len = b.length;
        if (i >= len || b[i] != 0x22) revert InvalidJsonData();
        unchecked {
            ++i;
        }
        while (i < len) {
            bytes1 c = b[i];
            if (c == 0x5c) {
                unchecked {
                    i += 2;
                }
                if (i > len) revert InvalidJsonData();
                continue;
            }
            if (c == 0x22) {
                return i + 1;
            }
            if (uint8(c) < 0x20) revert InvalidJsonData();
            unchecked {
                ++i;
            }
        }
        revert InvalidJsonData();
    }

    function _skipNestedJson(bytes memory b, uint256 i) internal pure returns (uint256) {
        uint256 len = b.length;
        bytes1 openChar = b[i];
        bytes1 closeChar = openChar == 0x7b ? bytes1(0x7d) : bytes1(0x5d);
        uint256 depth = 1;
        unchecked {
            ++i;
        }
        while (i < len && depth > 0) {
            bytes1 c = b[i];
            if (c == 0x22) {
                i = _skipJsonString(b, i);
                continue;
            }
            if (c == openChar) {
                unchecked {
                    ++depth;
                }
            } else if (c == closeChar) {
                unchecked {
                    --depth;
                }
            }
            unchecked {
                ++i;
            }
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
