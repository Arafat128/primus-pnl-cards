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

contract MockVerifierW1Cex is IPrimusZKTLS {
    function verifyAttestation(Attestation calldata) external pure override {}
}

/// @notice Regression test for W1-01: CEX URL prefix & unbound reponseResolve allow forging
///         verified Binance/OKX/Bybit PnL cards from public market endpoints or arbitrary JSONPaths.
contract W1CexUnboundUrlAndResolveTest is Test {
    PnLReceiptRegistry internal registry;
    address internal constant ATTACKER = address(0xBEEF);
    uint64 internal constant NOW_TS = 1_797_940_000;

    function setUp() public {
        vm.warp(NOW_TS);
        registry = new PnLReceiptRegistry(address(new MockVerifierW1Cex()));
    }

    function _makeCexAtt(
        string memory url,
        string memory method,
        AttNetworkResponseResolve[] memory resolves,
        string memory data
    ) internal pure returns (Attestation memory att) {
        Attestor[] memory attestors = new Attestor[](1);
        attestors[0] = Attestor(address(0x5Ed3176045F68617B0958a61ac1868875C98C14d), "https://primuslabs.xyz");
        bytes[] memory sigs = new bytes[](1);
        sigs[0] = hex"cafe0123";

        att = Attestation({
            recipient: ATTACKER,
            request: AttNetworkRequest({
                url: url,
                header: "",
                method: method,
                body: ""
            }),
            reponseResolve: resolves,
            data: data,
            attConditions: "",
            timestamp: NOW_TS,
            additionParams: '{"algorithmType":"proxytls"}',
            attestors: attestors,
            signatures: sigs
        });
    }

    function testRejectsPublicBinanceTickerEndpointForgingPnL() public {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](2);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.quoteVolume");
        resolves[1] = AttNetworkResponseResolve("pnl", "json", "$.lastPrice");

        Attestation memory att = _makeCexAtt(
            "https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT",
            "GET",
            resolves,
            '{"accountValue":"2500000000.00","pnl":"95000.00"}'
        );

        vm.prank(ATTACKER);
        vm.expectRevert(PnLReceiptRegistry.UnsupportedVenueUrl.selector);
        registry.anchorReceipt(att);
    }

    function testRejectsSpoofedCexJsonPathOnAuthenticatedEndpoint() public {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](2);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.totalWalletBalance");
        resolves[1] = AttNetworkResponseResolve("pnl", "json", "$.updateTime");

        Attestation memory att = _makeCexAtt(
            "https://fapi.binance.com/fapi/v2/account",
            "GET",
            resolves,
            '{"accountValue":"10.00","pnl":"1797940000000"}'
        );

        vm.prank(ATTACKER);
        vm.expectRevert(PnLReceiptRegistry.InvalidResponseResolve.selector);
        registry.anchorReceipt(att);
    }

    function testRejectsOkxPublicMarketEndpoint() public {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](1);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.data[0].volCcy24h");

        Attestation memory att = _makeCexAtt(
            "https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT",
            "GET",
            resolves,
            '{"accountValue":"999999999.00"}'
        );

        vm.prank(ATTACKER);
        vm.expectRevert(PnLReceiptRegistry.UnsupportedVenueUrl.selector);
        registry.anchorReceipt(att);
    }
}
