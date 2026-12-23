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

contract MockVerifierP1HlPnl is IPrimusZKTLS {
    function verifyAttestation(Attestation calldata) external pure override {}
}

/// @notice Regression tests for P-1: Hyperliquid cards must attest and store a real
///         unrealized PnL instead of defaulting `pnlUsd` to "0".
contract P1HyperliquidPnlResolveTest is Test {
    PnLReceiptRegistry internal registry;
    address internal constant TRADER = 0x000000000000000000000000000000000000bEEF;
    uint64 internal constant NOW_TS = 1_797_940_000;

    function setUp() public {
        vm.warp(NOW_TS);
        registry = new PnLReceiptRegistry(address(new MockVerifierP1HlPnl()));
    }

    function _hlResolves() internal pure returns (AttNetworkResponseResolve[] memory resolves) {
        resolves = new AttNetworkResponseResolve[](5);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.marginSummary.accountValue");
        resolves[1] = AttNetworkResponseResolve("totalNtlPos", "json", "$.marginSummary.totalNtlPos");
        resolves[2] = AttNetworkResponseResolve("withdrawable", "json", "$.withdrawable");
        resolves[3] = AttNetworkResponseResolve("totalMarginUsed", "json", "$.marginSummary.totalMarginUsed");
        resolves[4] = AttNetworkResponseResolve("assetPositions", "json", "$.assetPositions");
    }

    function _baseHlAtt(AttNetworkResponseResolve[] memory resolves, string memory data)
        internal
        pure
        returns (Attestation memory att)
    {
        Attestor[] memory attestors = new Attestor[](1);
        attestors[0] = Attestor(address(0x5Ed3176045F68617B0958a61ac1868875C98C14d), "https://primuslabs.xyz");
        bytes[] memory sigs = new bytes[](1);
        sigs[0] = hex"deadbeef";

        att = Attestation({
            recipient: TRADER,
            request: AttNetworkRequest({
                url: "https://api.hyperliquid.xyz/info",
                header: "",
                method: "POST",
                body: '{"type":"clearinghouseState","user":"0x000000000000000000000000000000000000beef"}'
            }),
            reponseResolve: resolves,
            data: data,
            attConditions: "",
            timestamp: NOW_TS * 1000,
            additionParams: '{"algorithmType":"proxytls"}',
            attestors: attestors,
            signatures: sigs
        });
    }

    function testAnchorsNonZeroHyperliquidUnrealizedPnlFromAssetPositions() public {
        Attestation memory att = _baseHlAtt(
            _hlResolves(),
            '{"accountValue":"13109.482328","totalNtlPos":"100.02765","withdrawable":"13104.514502","totalMarginUsed":"4.967826","assetPositions":[{"type":"oneWay","position":{"coin":"ETH","unrealizedPnl":"-0.0134"}},{"type":"oneWay","position":{"coin":"BTC","unrealizedPnl":"12.500000"}}]}'
        );

        uint256 id = registry.anchorReceipt(att);
        PnLReceiptRegistry.PnLReceipt memory r = registry.getReceipt(id);
        assertEq(r.venue, "hyperliquid");
        assertEq(r.accountValueUsd, "13109.482328");
        assertEq(r.pnlUsd, "12.4866");
        assertTrue(keccak256(bytes(r.pnlUsd)) != keccak256(bytes("0")));
    }

    function testAnchorsNegativeHyperliquidUnrealizedPnl() public {
        Attestation memory att = _baseHlAtt(
            _hlResolves(),
            '{"accountValue":"1000.00","assetPositions":[{"type":"oneWay","position":{"coin":"SOL","unrealizedPnl":"-42.75"}}]}'
        );

        uint256 id = registry.anchorReceipt(att);
        assertEq(registry.getReceipt(id).pnlUsd, "-42.75");
    }

    function testRejectsDisallowedHyperliquidPnlResolveKey() public {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](3);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.marginSummary.accountValue");
        resolves[1] = AttNetworkResponseResolve("assetPositions", "json", "$.assetPositions");
        resolves[2] = AttNetworkResponseResolve("pnl", "json", "$.time");

        Attestation memory att = _baseHlAtt(
            resolves,
            '{"accountValue":"0.0","pnl":"1797940000000","assetPositions":[]}'
        );

        vm.expectRevert(PnLReceiptRegistry.InvalidResponseResolve.selector);
        registry.anchorReceipt(att);
    }

    function testRejectsUnknownHyperliquidResolveKey() public {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](3);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.marginSummary.accountValue");
        resolves[1] = AttNetworkResponseResolve("assetPositions", "json", "$.assetPositions");
        resolves[2] = AttNetworkResponseResolve("totalRawUsd", "json", "$.marginSummary.totalRawUsd");

        Attestation memory att = _baseHlAtt(
            resolves,
            '{"accountValue":"1000.00","assetPositions":[]}'
        );

        vm.expectRevert(PnLReceiptRegistry.InvalidResponseResolve.selector);
        registry.anchorReceipt(att);
    }

    function testRejectsAssetPositionsBoundToWrongPath() public {
        AttNetworkResponseResolve[] memory resolves = _hlResolves();
        resolves[4] = AttNetworkResponseResolve("assetPositions", "json", "$.time");

        Attestation memory att = _baseHlAtt(
            resolves,
            '{"accountValue":"1000.00","assetPositions":[]}'
        );

        vm.expectRevert(PnLReceiptRegistry.InvalidResponseResolve.selector);
        registry.anchorReceipt(att);
    }

    function testRejectsMissingAssetPositionsResolve() public {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](1);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.marginSummary.accountValue");

        Attestation memory att = _baseHlAtt(
            resolves,
            '{"accountValue":"1000.00","pnl":"999.99"}'
        );

        vm.expectRevert(PnLReceiptRegistry.InvalidResponseResolve.selector);
        registry.anchorReceipt(att);
    }
}
