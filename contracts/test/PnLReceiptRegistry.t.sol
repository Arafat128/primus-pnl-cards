// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PnLReceiptRegistry} from "../src/PnLReceiptRegistry.sol";
import {
    IPrimusZKTLS,
    Attestation,
    AttNetworkRequest,
    AttNetworkResponseResolve,
    Attestor
} from "../src/interfaces/IPrimusZKTLS.sol";

contract MockPrimusVerifier is IPrimusZKTLS {
    bool public shouldReject;
    bytes32 public rejectDataHash;

    function setShouldReject(bool v) external {
        shouldReject = v;
    }

    function verifyAttestation(Attestation calldata att) external view override {
        if (shouldReject || att.signatures.length == 0 || att.signatures[0].length == 0) {
            revert("Invalid Primus signature");
        }
        if (rejectDataHash != bytes32(0) && keccak256(bytes(att.data)) == rejectDataHash) {
            revert("Tampered attestation");
        }
    }
}

contract PnLReceiptRegistryTest is Test {
    MockPrimusVerifier internal verifier;
    PnLReceiptRegistry internal registry;

    address internal constant TRADER = 0xdfc24b077bc1425AD1DEA75bCB6f8158E10Df303;
    address internal constant ATTACKER = address(0xBEEF);
    uint64 internal constant NOW_TS = 1_797_940_000;

    function setUp() public {
        vm.warp(NOW_TS);
        verifier = new MockPrimusVerifier();
        registry = new PnLReceiptRegistry(address(verifier));
    }

    function _hyperliquidAtt(address recipient, string memory userHex, uint64 ts, string memory data)
        internal
        pure
        returns (Attestation memory att)
    {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](5);
        resolves[0] = AttNetworkResponseResolve("accountValue", "", "$.marginSummary.accountValue");
        resolves[1] = AttNetworkResponseResolve("totalNtlPos", "", "$.marginSummary.totalNtlPos");
        resolves[2] = AttNetworkResponseResolve("withdrawable", "", "$.withdrawable");
        resolves[3] = AttNetworkResponseResolve("totalMarginUsed", "", "$.marginSummary.totalMarginUsed");
        resolves[4] = AttNetworkResponseResolve("assetPositions", "json", "$.assetPositions");

        Attestor[] memory attestors = new Attestor[](1);
        attestors[0] = Attestor(address(0x5Ed3176045F68617B0958a61ac1868875C98C14d), "https://primuslabs.xyz");

        bytes[] memory sigs = new bytes[](1);
        sigs[0] = hex"deadbeef";

        att = Attestation({
            recipient: recipient,
            request: AttNetworkRequest({
                url: "https://api.hyperliquid.xyz/info",
                header: "",
                method: "POST",
                body: string.concat('{"type":"clearinghouseState","user":"', userHex, '"}')
            }),
            reponseResolve: resolves,
            data: data,
            attConditions: '[{"op":"REVEAL_STRING","field":"$.marginSummary.accountValue","reveal_id":"accountValue"}]',
            timestamp: ts,
            additionParams: '{"algorithmType":"proxytls"}',
            attestors: attestors,
            signatures: sigs
        });
    }

    function _cexAtt(address recipient, string memory url, uint64 ts, string memory data)
        internal
        pure
        returns (Attestation memory att)
    {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](2);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.totalWalletBalance");
        resolves[1] = AttNetworkResponseResolve("pnl", "json", "$.totalUnrealizedProfit");

        Attestor[] memory attestors = new Attestor[](1);
        attestors[0] = Attestor(address(0x5Ed3176045F68617B0958a61ac1868875C98C14d), "https://primuslabs.xyz");

        bytes[] memory sigs = new bytes[](1);
        sigs[0] = hex"cafe0123";

        att = Attestation({
            recipient: recipient,
            request: AttNetworkRequest({
                url: url,
                header: "",
                method: "GET",
                body: ""
            }),
            reponseResolve: resolves,
            data: data,
            attConditions: '[{"op":"REVEAL_STRING","field":"$.totalWalletBalance","reveal_id":"accountValue"}]',
            timestamp: ts,
            additionParams: '{"algorithmType":"proxytls"}',
            attestors: attestors,
            signatures: sigs
        });
    }

    function testConstructorRejectsZeroVerifier() public {
        vm.expectRevert(PnLReceiptRegistry.ZeroVerifierAddress.selector);
        new PnLReceiptRegistry(address(0));
    }

    function testAnchorHyperliquidReceiptHappyPathWithMsTimestampAndAttConditions() public {
        Attestation memory att = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            (NOW_TS - 30) * 1000, // millisecond timestamp as returned by Primus
            '{"accountValue":"2619691.93","totalMarginUsed":"477.86","totalNtlPos":"0.0","withdrawable":"2619214.06","assetPositions":[]}'
        );

        // Relayer can submit a Hyperliquid receipt because att.recipient == body.user
        vm.prank(ATTACKER);
        uint256 id = registry.anchorReceipt(att);
        assertEq(id, 0);
        assertEq(registry.getReceiptCount(), 1);

        PnLReceiptRegistry.PnLReceipt memory r = registry.getReceipt(0);
        assertEq(r.id, 0);
        assertEq(r.trader, TRADER);
        assertEq(r.recipient, TRADER);
        assertEq(r.venue, "hyperliquid");
        assertEq(r.accountValueUsd, "2619691.93");
        assertEq(r.pnlUsd, "0");
        assertEq(r.attestedAt, NOW_TS - 30);
        assertEq(r.anchoredAt, NOW_TS);
        assertTrue(registry.usedProofs(r.proofHash));

        uint256[] memory ids = registry.getTraderReceiptIds(TRADER);
        assertEq(ids.length, 1);
        assertEq(ids[0], 0);
    }

    function testAnchorCexBinanceHappyPath() public {
        Attestation memory att = _cexAtt(
            TRADER,
            "https://fapi.binance.com/fapi/v2/account",
            NOW_TS - 10,
            '{"accountValue":"42500.50","pnl":"+8120.25"}'
        );

        vm.prank(TRADER);
        uint256 id = registry.anchorReceipt(att);
        PnLReceiptRegistry.PnLReceipt memory r = registry.getReceipt(id);
        assertEq(r.venue, "binance");
        assertEq(r.trader, TRADER);
        assertEq(r.accountValueUsd, "42500.50");
        assertEq(r.pnlUsd, "+8120.25");
    }

    function testRejectsTamperedSignature() public {
        verifier.setShouldReject(true);
        Attestation memory att = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            NOW_TS * 1000,
            '{"accountValue":"1000.00","assetPositions":[]}'
        );
        vm.expectRevert("Invalid Primus signature");
        registry.anchorReceipt(att);
    }

    function testRejectsUnsupportedUrl() public {
        Attestation memory att = _cexAtt(
            TRADER,
            "https://evil.example.com/api/pnl",
            NOW_TS,
            '{"accountValue":"999999","pnl":"999999"}'
        );
        vm.prank(TRADER);
        vm.expectRevert(PnLReceiptRegistry.UnsupportedVenueUrl.selector);
        registry.anchorReceipt(att);
    }

    function testRejectsExpiredTimestamp() public {
        uint64 oldTs = NOW_TS - 3601;
        Attestation memory att = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            oldTs * 1000,
            '{"accountValue":"1000.00","assetPositions":[]}'
        );
        vm.expectRevert(abi.encodeWithSelector(PnLReceiptRegistry.ProofExpired.selector, oldTs, NOW_TS));
        registry.anchorReceipt(att);
    }

    function testRejectsFutureTimestamp() public {
        uint64 futureTs = NOW_TS + 301;
        Attestation memory att = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            futureTs,
            '{"accountValue":"1000.00","assetPositions":[]}'
        );
        vm.expectRevert(abi.encodeWithSelector(PnLReceiptRegistry.FutureTimestamp.selector, futureTs, NOW_TS));
        registry.anchorReceipt(att);
    }

    function testRejectsReplay() public {
        Attestation memory att = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            NOW_TS * 1000,
            '{"accountValue":"1000.00","assetPositions":[]}'
        );
        registry.anchorReceipt(att);
        bytes32 proofHash = registry.computeProofHash(att);
        vm.expectRevert(abi.encodeWithSelector(PnLReceiptRegistry.ProofAlreadyUsed.selector, proofHash));
        registry.anchorReceipt(att);
    }

    function testRejectsUnauthorizedRecipientForHyperliquid() public {
        // Attacker tries to bind TRADER's Hyperliquid data to ATTACKER's recipient
        Attestation memory att = _hyperliquidAtt(
            ATTACKER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            NOW_TS * 1000,
            '{"accountValue":"2619691.93","assetPositions":[]}'
        );
        vm.expectRevert(
            abi.encodeWithSelector(PnLReceiptRegistry.UnauthorizedRecipient.selector, TRADER, ATTACKER)
        );
        registry.anchorReceipt(att);
    }

    function testRejectsThirdPartySubmitterForCexProof() public {
        Attestation memory att = _cexAtt(
            TRADER,
            "https://www.okx.com/api/v5/account/balance",
            NOW_TS,
            '{"accountValue":"12000","pnl":"500"}'
        );
        vm.prank(ATTACKER);
        vm.expectRevert(
            abi.encodeWithSelector(PnLReceiptRegistry.UnauthorizedRecipient.selector, TRADER, ATTACKER)
        );
        registry.anchorReceipt(att);
    }

    function testRejectsWrongResolvePath() public {
        Attestation memory att = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            NOW_TS * 1000,
            '{"accountValue":"1000.00","assetPositions":[]}'
        );
        att.reponseResolve[0].parsePath = "$.spoofed.path";
        vm.expectRevert(PnLReceiptRegistry.InvalidResponseResolve.selector);
        registry.anchorReceipt(att);
    }

    function testJsonParserRejectsDuplicateKeyAndMalformedJson() public {
        // Duplicate key
        Attestation memory dup = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            NOW_TS * 1000,
            '{"accountValue":"100","accountValue":"999999","assetPositions":[]}'
        );
        vm.expectRevert(PnLReceiptRegistry.InvalidJsonData.selector);
        registry.anchorReceipt(dup);

        // Trailing garbage
        Attestation memory trailing = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            NOW_TS * 1000,
            '{"accountValue":"100","assetPositions":[]}garbage'
        );
        vm.expectRevert(PnLReceiptRegistry.InvalidJsonData.selector);
        registry.anchorReceipt(trailing);

        // Non-numeric metric injection
        Attestation memory badMetric = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            NOW_TS * 1000,
            '{"accountValue":"100;injected","assetPositions":[]}'
        );
        vm.expectRevert(PnLReceiptRegistry.InvalidMetricValue.selector);
        registry.anchorReceipt(badMetric);
    }

    function testJsonParserHandlesNestedAndEscapedStrings() public {
        Attestation memory att = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            NOW_TS * 1000,
            '{"note":"escaped \\"quote\\"","meta":{"nested":[1,2,{"a":"b"}]},"accountValue":"5555.55","pnl":"-123.45","assetPositions":[{"type":"oneWay","position":{"coin":"ETH","unrealizedPnl":"-12.34"}},{"type":"oneWay","position":{"coin":"BTC","unrealizedPnl":"20.50"}}]}'
        );
        uint256 id = registry.anchorReceipt(att);
        PnLReceiptRegistry.PnLReceipt memory r = registry.getReceipt(id);
        assertEq(r.accountValueUsd, "5555.55");
        // Unbound top-level `pnl` is ignored; attested position PnL is summed instead.
        assertEq(r.pnlUsd, "8.16");
    }

    function testGetReceiptRevertsNotFoundAndPaginationWorks() public {
        vm.expectRevert(abi.encodeWithSelector(PnLReceiptRegistry.ReceiptNotFound.selector, 0));
        registry.getReceipt(0);

        Attestation memory att = _hyperliquidAtt(
            TRADER,
            "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
            NOW_TS * 1000,
            '{"accountValue":"1234.56","assetPositions":[]}'
        );
        registry.anchorReceipt(att);

        PnLReceiptRegistry.PnLReceipt[] memory page = registry.getReceipts(0, 10);
        assertEq(page.length, 1);
        assertEq(page[0].accountValueUsd, "1234.56");

        PnLReceiptRegistry.PnLReceipt[] memory emptyPage = registry.getReceipts(5, 10);
        assertEq(emptyPage.length, 0);
    }
}
